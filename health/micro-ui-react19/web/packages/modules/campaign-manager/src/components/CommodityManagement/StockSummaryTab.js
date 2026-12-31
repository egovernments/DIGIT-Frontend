import React, { useState, useMemo, useCallback, useRef, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Loader, Button, Toast, Tag } from "@egovernments/digit-ui-components";
import DataSyncCard from "./DataSyncCard";
import SummaryCard from "./SummaryCard";
import ReusableTableWrapper from "./ReusableTableWrapper";
import CommodityDataState, { CommodityDataWarnings } from "./CommodityDataState";
import GenericChart from "./GenericChart";
import CommodityShipmentPopup from "./CommodityShipmentPopup";
import getProjectServiceUrl from "../../utils/getProjectServiceUrl";
import { I18N_KEYS } from "../../utils/i18nKeyConstants";
import usePaginatedSearch from "../../hooks/usePaginatedSearch";
import useStockRecords from "../../hooks/useStockRecords";
import useStockIndexSync from "../../hooks/useStockIndexSync";
import useFacilityBalances from "../../hooks/useFacilityBalances";
import useFacilityStockList from "../../hooks/useFacilityStockList";
import useCommodityExport from "../../hooks/useCommodityExport";
import {
  SORT_FIELDS,
  TERM_FIELDS,
  buildRangeFilters,
  availableFromRow,
  resolveTransactionName,
  clampSearchText,
} from "../../utils/commodityApi";

/** §5 — do not send a search on every keystroke. */
const SEARCH_DEBOUNCE_MS = 400;

/** §3.4 pages count FACILITIES, not table rows: one facility with three products is three rows. */
const FACILITY_PAGE_SIZE = 50;

/** Shown instead of a figure that could not be loaded or is not a real quantity. */
const NO_FIGURE = "—";

/**
 * Transaction List column -> §3.1 sort field.
 *
 * This list is ISSUED records where the user's facility is the SENDER, so
 * `facilityName` is always the dispatcher and `transactingFacilityName` always
 * the receiver — the mapping holds for every row, which is not true on the
 * Pending Returns tab.
 *
 * Type and Boundary are absent on purpose and lose their sort control: both are
 * derived in the browser (staff-vs-facility is inferred from whether the
 * facility API knew the id; boundary is resolved against the campaign
 * hierarchy), so no stored field can order them. Sorting them per page would
 * order the page against itself and read as a campaign-wide sort.
 */
const SORT_FIELD_BY_COLUMN = {
  warehouseName: SORT_FIELDS.facilityName,
  toFacility: SORT_FIELDS.transactingFacilityName,
  commodity: SORT_FIELDS.productName,
  quantity: SORT_FIELDS.quantity,
  displayStatus: SORT_FIELDS.status,
};

const toCamelCase = (str) =>
  str.split(" ")
    .map((word, i) => (i === 0 ? word.toLowerCase() : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()))
    .join("");

const StockSummaryTab = ({ stockSummary, dateRange, refreshToken, tenantId, campaignId, campaignNumber, projectId, isCompleted, userBoundary, userBoundaries, isTopLevel, sortedHierarchy }) => {
  const { t } = useTranslation();
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [summarySearchQuery, setSummarySearchQuery] = useState("");
  const [debouncedSummarySearch, setDebouncedSummarySearch] = useState("");
  const [pageSize, setPageSize] = useState(10);
  const [activeSubTab, setActiveSubTab] = useState("transactions");
  const [shipmentFacility, setShipmentFacility] = useState(null); // { id, name } for CommodityShipmentPopup
  const [showToast, setShowToast] = useState(null);
  const fullPageRef = useRef();

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSummarySearch(summarySearchQuery), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [summarySearchQuery]);

  // Fetch project facilities using the selected project (not derived from context).
  // Moved ahead of everything else: the facility scope is now sent WITH each
  // query rather than applied to the answer, so nothing can be asked until it
  // is known.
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
  const { data: userFacilityIds = new Set(), isLoading: projectFacilitiesLoading } = usePaginatedSearch(projectFacilityCriteria);

  // User's own facility: first project facility (primary facility for shipment actions)
  const userOwnFacilityId = useMemo(() => {
    if (!userFacilityIds.size) return null;
    return userFacilityIds.values().next().value;
  }, [userFacilityIds]);

  const ownFacilityIdList = useMemo(() => [...userFacilityIds], [userFacilityIds]);

  /**
   * §2.3 — dates filter on Data.createdTime through rangeFilters. The record
   * list takes a window; balances take only an upper bound, because a balance
   * needs every movement that came before it.
   */
  const rangeFilters = useMemo(
    () =>
      buildRangeFilters(
        dateRange && dateRange.preset === "cumulative" ? "cumulative" : "window",
        dateRange
      ),
    [dateRange]
  );

  /**
   * §3.1 — the Transaction List: ISSUED records dispatched BY the user's own
   * facilities. Both halves of that sentence are now sent to the server.
   *
   * With no own facility the scope is left off, which is what the screen did
   * before: the local guard was `userFacilityIds.size > 0 && !has(senderId)`,
   * so an unknown facility set showed every dispatch rather than none.
   */
  const recordTermFilters = useMemo(
    () => ({ [TERM_FIELDS.stockEntryType]: "ISSUED" }),
    []
  );

  const recordFacilityFilter = useMemo(() => {
    if (!ownFacilityIdList.length) return undefined;
    return { facilityIds: ownFacilityIdList, role: "SENDER" };
  }, [ownFacilityIdList]);

  const [sort, setSort] = useState({ field: SORT_FIELDS.createdTime, order: "desc" });

  const handleSortChange = useCallback((columnKey, direction) => {
    const field = SORT_FIELD_BY_COLUMN[columnKey];
    // A column with no backing field must not silently sort one page only.
    if (!field) return;
    setSort({ field, order: direction === "desc" ? "desc" : "asc" });
  }, []);

  const {
    records,
    total: recordsTotal,
    pageIndex,
    canNext,
    canPrev,
    goNext,
    goPrev,
    goFirst,
    failure: recordsFailure,
    errorCode: recordsErrorCode,
    hasFailed: recordsHaveFailed,
    isLoading: recordsLoading,
    isFetching: recordsFetching,
    refetch: refetchRecords,
  } = useStockRecords({
    campaignNumber,
    tenantId,
    queryName: "commodityStockTransactionList",
    pageSize,
    sort,
    termFilters: recordTermFilters,
    rangeFilters,
    facilityFilter: recordFacilityFilter,
    searchText: debouncedSearch,
    enabled: !projectFacilitiesLoading,
  });

  /**
   * §3.3 — the commodity cards, and the stock figures the Ship Commodity dialog
   * validates against. Both are balances for the user's own facilities, so one
   * call serves both.
   *
   * No date is sent: a balance that ignored movements before the selected
   * window would not be a balance.
   */
  const {
    byProduct: balancesByProduct,
    byFacility: balancesByFacility,
    productsDropped: balanceProductsDropped,
    facilitiesDropped: balanceFacilitiesDropped,
    noMeasuresMatched: balanceNoMeasures,
    failure: balancesFailure,
    errorCode: balancesErrorCode,
    hasFailed: balancesFailed,
    isLoading: balancesLoading,
    refetch: refetchBalances,
  } = useFacilityBalances({
    campaignNumber,
    tenantId,
    facilityIds: ownFacilityIdList,
    enabled: !projectFacilitiesLoading && ownFacilityIdList.length > 0,
  });

  /**
   * §3.4 — the Stock Summary List. The backend walks the dispatch graph that
   * the browser used to walk with a BFS over every loaded record, so the list
   * is no longer limited to the facilities that happened to fit under the
   * 10,000-record ceiling.
   */
  const {
    rows: facilityStockRows,
    pageIndex: summaryPageIndex,
    facilities: summaryFacilities,
    canNext: summaryCanNext,
    canPrev: summaryCanPrev,
    goNext: summaryGoNext,
    goPrev: summaryGoPrev,
    totalFacilities,
    productsDropped: summaryProductsDropped,
    facilitiesDropped: summaryFacilitiesDropped,
    facilityScopeComplete,
    noMeasuresMatched: summaryNoMeasures,
    failure: summaryFailure,
    errorCode: summaryErrorCode,
    hasFailed: summaryHasFailed,
    isLoading: summaryLoading,
    isFetching: summaryFetching,
    refetch: refetchSummary,
  } = useFacilityStockList({
    campaignNumber,
    tenantId,
    rootFacilityIds: ownFacilityIdList,
    includeRoots: false,
    facilitySearchText: debouncedSummarySearch,
    dateRange,
    pageSize: FACILITY_PAGE_SIZE,
    enabled: !projectFacilitiesLoading && activeSubTab === "stockSummary",
  });

  const { waitForRecords } = useStockIndexSync({ campaignNumber, tenantId });

  // §5 — walks the cursor to the end so an export covers the whole list, not
  // the page on screen.
  const { exportRecords, exportFacilityStock, isExporting, progress: exportProgress } =
    useCommodityExport({ campaignNumber, tenantId });

  /**
   * §4.3 — resolve names for what is actually on screen: the current record
   * page, the current facility page, and the user's own balances. Previously
   * this covered every facility in the campaign.
   */
  const { facilityIds, productVariantIds } = useMemo(() => {
    const fIds = new Set();
    const pvIds = new Set();
    records.forEach(stock => {
      if (stock.senderId) fIds.add(stock.senderId);
      if (stock.receiverId) fIds.add(stock.receiverId);
      if (stock.productVariantId) pvIds.add(stock.productVariantId);
    });
    facilityStockRows.forEach(row => {
      if (row.facilityId) fIds.add(row.facilityId);
      if (row.productVariantId) pvIds.add(row.productVariantId);
    });
    Object.keys(balancesByProduct).forEach(pvId => pvIds.add(pvId));
    ownFacilityIdList.forEach(id => fIds.add(id));
    return { facilityIds: [...fIds], productVariantIds: [...pvIds] };
  }, [records, facilityStockRows, balancesByProduct, ownFacilityIdList]);

  // Fetch facility details by IDs (name + usage/type)
  const facilitySearchCriteria = useMemo(() => ({
    url: `/facility/v1/_search`,
    params: { tenantId },
    body: { Facility: { id: facilityIds } },
    dataKey: "Facilities",
    config: {
      enabled: !!facilityIds.length && !!tenantId,
      select: (data) => {
        const nameMap = {};


        const usageMap = {};
        (data?.Facilities || []).forEach(f => {
          if (f.id) {
            nameMap[f.id] = f.name || f.id;


            usageMap[f.id] = f.usage || f.facilityType || "";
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
        return { nameMap, usageMap };
      },
    },
  }), [tenantId, facilityIds]);
  const { data: facilityMaps, isLoading: facilitiesLoading } = usePaginatedSearch(facilitySearchCriteria);
  const facilityNameMap = facilityMaps?.nameMap || {};


  const facilityUsageMap = facilityMaps?.usageMap || {};

  /**
   * facilityId -> its own area, from the §3.4 facilities[] block.
   *
   * This is the only source that says where a facility actually is, so the
   * Stock Summary List uses it first. A store that received stock would
   * otherwise pick up the sender's area from a transaction record - that is
   * why RG Store Aliero 0027 showed Aliero when it sits in Bagidara.
   */
  const facilityBoundaryFromApi = useMemo(() => {
    const map = {};
    (summaryFacilities || []).forEach((facility) => {
      if (!facility) return;
      const id = facility.facilityId || facility.id;
      const bhc = facility.boundaryHierarchyCode || facility.boundaryHierarchy;
      if (id && bhc && !map[id]) map[id] = bhc;
    });
    return map;
  }, [summaryFacilities]);

  /**
   * Fallback areas, for ids that facilities[] does not cover.
   *
   * A record's boundaryHierarchyCode belongs to that record's own facilityId,
   * not to both ends of the transaction. Giving it to senderId and receiverId
   * as well is what let one facility show another's area.
   *
   * First match wins, and only what is on screen is used.
   */
  const facilityBoundaryHierarchyMap = useMemo(() => {
    const map = {};
    const take = (id, bhc) => {
      if (id && bhc && !map[id]) map[id] = bhc;
    };
    facilityStockRows.forEach((row) => {
      take(row.facilityId, row.boundaryHierarchyCode);
    });
    records.forEach((stock) => {
      take(stock.facilityId, stock.boundaryHierarchyCode);
    });
    return map;
  }, [records, facilityStockRows]);

  // Map staff/user IDs → display name (nameOfUser field).
  // facilityId on each record is the creator's own ID (staff UUID for staff members).
  // Used as fallback when facilityNameMap (from facility API) has no entry for an ID.
  const userNameMap = useMemo(() => {
    const map = {};
    records.forEach((stock) => {
      if (stock.nameOfUser && stock.facilityId && !map[stock.facilityId]) {
        map[stock.facilityId] = stock.nameOfUser;
      }
    });
    facilityStockRows.forEach((row) => {
      if (row.nameOfUser && row.facilityId && !map[row.facilityId]) {
        map[row.facilityId] = row.nameOfUser;
      }
    });
    return map;
  }, [records, facilityStockRows]);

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

  // Per-facility commodity summaries for the SummaryCards (non-top-level users).
  //
  // These used to be recomputed here by replaying every stock record and
  // applying the double-counting rules by hand. §3.3 returns the same totals
  // already summed, over the whole campaign rather than the loaded slice.
  const facilityCommoditySummaries = useMemo(() => {
    if (isTopLevel || !ownFacilityIdList.length || balancesFailed) return [];
    return Object.values(balancesByProduct).map((row) => {
      // §3.3: availability is the server's `balance`, which since
      // 31 December 2026 includes returns a store accepted back.
      const available = availableFromRow(row);
      return {
        name: productNameMap[row.productVariantId] || row.productVariantId,
        totalReceived: row.totalReceived,
        totalAccepted: row.totalAccepted,
        totalIssued: row.totalIssued,
        totalReturned: row.totalReturned,
        totalInTransitIn: row.totalInTransitIn,
        // A negative availability is not a quantity, it is a sign that
        // dispatches have outrun confirmed arrivals. Showing it as a number
        // would present a deficit as stock on hand.
        balance: available < 0 ? NO_FIGURE : available,
      };
    });
  }, [isTopLevel, ownFacilityIdList, balancesByProduct, balancesFailed, productNameMap]);


  // Use per-facility summaries when available, otherwise fall back to global
  const { commoditySummaries: globalCommoditySummaries = [], dataSyncStats: syncStats } = stockSummary || {};
  const commoditySummaries = facilityCommoditySummaries.length > 0 ? facilityCommoditySummaries : globalCommoditySummaries;
  // If the sync counts failed to load, show a dash instead of 0.
  const syncFailed = !!(syncStats && syncStats.failed);
  const syncFigure = (value) =>
    syncFailed || typeof value !== "number" ? NO_FIGURE : value.toLocaleString();
  const dataSyncStats = {
    total: syncFigure(syncStats && syncStats.totalFacilities),
    synced: syncFigure(syncStats && syncStats.syncedFacilities),
    syncRate:
      syncFailed || typeof (syncStats && syncStats.syncRate) !== "number"
        ? NO_FIGURE
        : `${syncStats.syncRate}%`,
  };

  // Builds the boundary label from one record's boundaryHierarchyCode.
  // Walks from the lowest level up and uses the first boundary it finds.
  const boundaryDisplayFromCode = useCallback((bhc) => {
    if (!bhc || !sortedHierarchy?.length) return "N/A";

    // Search from lowest hierarchy level upward for the first available boundary
    for (let i = sortedHierarchy.length - 1; i >= 0; i--) {
      const key = toCamelCase(sortedHierarchy[i].boundaryType);
      if (bhc[key]) {
        return `${t(bhc[key])} (${t(sortedHierarchy[i].boundaryType)})`;
      }
    }
    return "N/A";
  }, [sortedHierarchy, t]);

  // Fallback for rows with no boundaryHierarchyCode of their own. The map
  // keeps only the first value seen per facility, so prefer the record.
  const getBoundaryDisplay = useCallback(
    (facilityId) => boundaryDisplayFromCode(facilityBoundaryHierarchyMap[facilityId]),
    [facilityBoundaryHierarchyMap, boundaryDisplayFromCode]
  );



  /**
   * Per-transaction rows for the current page.
   *
   * "ISSUED" and "where the user's facility is the sender" are now termFilters
   * and facilityFilter on the request, so no row arrives that would be thrown
   * away here. Ordering comes from the `sort` sent with the request; re-sorting
   * would only reorder one page against itself.
   */
  /**
   * Shapes one §3.1 record into a table row.
   *
   * A useCallback rather than inline, so the §5 export runs every exported row
   * through exactly the same mapping the table uses. An export that formatted
   * rows separately would drift from the screen it claims to be a copy of.
   */
  const transformRecordForExport = useCallback(
    (stock) => {
      // Map raw status to display status
      // Must stay in step with the screen's own mapping, or an exported row
      // reads differently from the row it was copied from. §3.1 adds LOST and
      // DAMAGED; they are fixed words, with no localisation key.
      const statusDisplayMap = {
        ACCEPTED: "Completed",
        IN_TRANSIT: "In-Transit",
        REJECTED: "Rejected",
        LOST: "Lost",
        DAMAGED: "Damaged",
      };
      const senderId = stock.senderId;
      const receiverId = stock.receiverId;
      const status = stock.status || "";

      const productName =
        productNameMap[stock?.productVariantId] ||
        stock?.productName ||
        stock?.additionalFields?.fields?.find((f) => f.key === "productName")
          ?.value || "Unknown";
      const qty = stock.quantity || 0;

      // Determine type: if sender/receiver is not in facility API response, it's a staff member
      let rowType;
      if (!facilityNameMap[senderId] && !facilityNameMap[receiverId]) {
        rowType = t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_STAFF);
      } else if (stock.senderType === "WAREHOUSE" || stock.receiverType === "WAREHOUSE") {
        rowType = "Warehouse";
      } else {
        rowType = "Facility";
      }

      return {
        // No facilities[] on this list, so fall back to the name on the
        // record. Use senderName/receiverName, which already match the
        // direction — facilityName alone would be wrong on inbound rows.
        warehouseName: resolveTransactionName(
          facilityNameMap[senderId] || userNameMap[senderId],
          stock.senderName,
          senderId
        ),
        fromFacilityId: senderId || "N/A",
        toFacility: resolveTransactionName(
          facilityNameMap[receiverId] || userNameMap[receiverId],
          stock.receiverName,
          receiverId
        ),
        toFacilityId: receiverId || "N/A",
        type: rowType,
        // Use the boundary on this record. The per-facility map keeps only
        // the first one seen, which may belong to a different transaction.
        boundary: stock.boundaryHierarchyCode
          ? boundaryDisplayFromCode(stock.boundaryHierarchyCode)
          : getBoundaryDisplay(senderId),
        commodity: productName,
        quantity: qty,
        displayStatus: statusDisplayMap[status] || status || "N/A",
        rawStatus: status,
        facilityId: userOwnFacilityId || senderId,
        productVariantId: stock.productVariantId,
        createdTime: stock.auditDetails?.createdTime || 0,
      };
    },
    [facilityNameMap, userNameMap, productNameMap, userOwnFacilityId, getBoundaryDisplay, boundaryDisplayFromCode, t]
  );

  const warehouseData = useMemo(
    () => (records.length ? records.map(transformRecordForExport) : []),
    [records, transformRecordForExport]
  );

  /**
   * §3.4 — the Stock Summary List: facilities below the user's own, with their
   * per-commodity totals.
   *
   * This replaces a two-pass computation over every loaded record: a BFS that
   * followed ISSUED sender -> receiver edges out from the user's facilities to
   * discover descendants, then a re-tally of the same records against that set.
   * Both passes could only ever see the records that fitted under the search
   * store's 10,000-row ceiling, so on a large campaign the list silently
   * omitted facilities and under-reported the ones it did show.
   *
   * The backend applies the same dispatch-graph rule, over the whole campaign.
   * Staff who received stock are included, which is why a row can carry
   * `nameOfUser` where a facility name would otherwise be.
   */
  const transformFacilityRowForExport = useCallback(
    // The export makes its own API calls, so it passes its own
    // noMeasuresMatched and its own facilities[] areas in `opts`.
    (row, opts) => {
    const options = opts || {};
    const noMeasures =
      options.noMeasures === undefined ? summaryNoMeasures : options.noMeasures;
    const boundaryFromApi = options.boundaryByFacility || facilityBoundaryFromApi;

    // The facility's own area. facilities[] first - it is the only source that
    // says where this facility is. Only then the row, then the shared map.
    const areaOf = (fId) =>
      boundaryFromApi[fId] || row.boundaryHierarchyCode || facilityBoundaryHierarchyMap[fId];

    const getBoundaryHierarchyDisplay = (fId) => {
      const bhc = areaOf(fId);
      if (!bhc) return "N/A";
      const codes = Object.values(bhc).filter(Boolean);
      if (!codes.length) return "N/A";
      return codes.map((code) => t(code)).join(", ");
    };

    // A row is a staff member when the facility API does not know its id.
    // For staff, nameOfUser is the display name and facilityName is the login
    // name. nameOfUser can be null, so fall back to the login name instead of
    // showing a UUID. Skip a name that is just the id repeated.
    const resolveName = (fId, embedded) => {
      if (facilityNameMap[fId]) return facilityNameMap[fId];
      if (userNameMap[fId]) return userNameMap[fId];
      if (embedded && embedded !== fId) return embedded;
      return fId;
    };

    // noMeasuresMatched means the server could not work out the totals.
    // Show a dash, not 0 — "we don't know" is not "this facility has none".
    const figure = (value) => (noMeasures ? NO_FIGURE : value || 0);

    // §3.3/§3.4: availability is the server's `balance`, which since
    // 31 December 2026 includes returns a store accepted back.
    const available = availableFromRow(row);
    return {
        facilityId: row.facilityId,
        facilityName: resolveName(row.facilityId, row.facilityName),
        // For staff, facilityName is their login name. Kept so the cell can
        // show it under the display name. Dropped if it is just the id.
        staffName:
          !facilityNameMap[row.facilityId] && row.facilityName && row.facilityName !== row.facilityId
            ? row.facilityName
            : null,
        facilityType:
          facilityUsageMap[row.facilityId] ||
          (!facilityNameMap[row.facilityId] ? t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_STAFF) : "\u2014"),
        boundary: boundaryDisplayFromCode(areaOf(row.facilityId)),
        boundaryHierarchy: getBoundaryHierarchyDisplay(row.facilityId),
        productVariantId: row.productVariantId,
        commodity: productNameMap[row.productVariantId] || row.productName || "Unknown",
        totalReceived: figure(row.totalReceived),
        totalAccepted: figure(row.totalAccepted),
        totalIssued: figure(row.totalIssued),
        totalRejected: figure(row.totalRejected),
        totalReturned: figure(row.totalReturned),
        totalInTransitIn: figure(row.totalInTransitIn),
        // A deficit is not a stock figure. Showing it as one is what made a
        // facility appear to hold -1411 units.
        balance: noMeasures || available < 0 ? NO_FIGURE : available,
      };
    },
    [
      facilityNameMap,
      facilityUsageMap,
      userNameMap,
      productNameMap,
      boundaryDisplayFromCode,
      facilityBoundaryFromApi,
      facilityBoundaryHierarchyMap,
      summaryNoMeasures,
      t,
    ]
  );

  // No local sort: §3.4 always returns facilities A to Z and offers no sort
  // field, so every column of this table has its sort control turned off.
  const facilityStockSummaryRows = useMemo(
    () => (facilityStockRows.length ? facilityStockRows.map((row) => transformFacilityRowForExport(row)) : []),
    [facilityStockRows, transformFacilityRowForExport]
  );

  /**
   * Stock the Ship Commodity dialog validates against:
   * { facilityId: { productVariantId: available } }.
   *
   * This used to be replayed from every stock record, applying the
   * double-counting rules by hand. §3.3 returns the same totals, so the figure
   * the dialog blocks on is now the one the server computed.
   *
   * The raw value is passed through WITHOUT clamping, so the dialog can tell a
   * deficit from a genuine zero. It clamps to 0 itself when showing the figure
   * (§3.3) and pairs it with the quantity in transit, which is what makes the
   * zero explicable rather than arbitrary.
   */
  const facilityStockMap = useMemo(() => {
    const map = {};
    Object.keys(balancesByFacility).forEach((facilityId) => {
      map[facilityId] = {};
      Object.keys(balancesByFacility[facilityId]).forEach((pvId) => {
        map[facilityId][pvId] = availableFromRow(balancesByFacility[facilityId][pvId]);
      });
    });
    return map;
  }, [balancesByFacility]);

  // Stock dispatched to the facility but not yet accepted (§3.3
  // totalInTransitIn). Passed alongside the balance so a refusal at zero can
  // say why the stock is not countable yet.
  const facilityInTransitMap = useMemo(() => {
    const map = {};
    Object.keys(balancesByFacility).forEach((facilityId) => {
      map[facilityId] = {};
      Object.keys(balancesByFacility[facilityId]).forEach((pvId) => {
        map[facilityId][pvId] = balancesByFacility[facilityId][pvId].totalInTransitIn || 0;
      });
    });
    return map;
  }, [balancesByFacility]);

  // Build product variant list for the commodity dropdown
  const productVariantList = useMemo(() => {
    return productVariants.map((v) => ({
      productVariantId: v.id,
      name: productNameMap[v.id] || v.sku || v.id,
    }));
  }, [productVariants, productNameMap]);

  // Search is sent with the query now (§3.1 searchText), so it matches records
  // across the whole campaign rather than only the ones on this page.
  const filteredData = warehouseData;

  const columns = [
    {
      label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_FROM_FACILITY),
      key: "warehouseName",
      grow: 1.5,
      minWidth: "180px",
      sortable: true,
    },
    {
      label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_TO_FACILITY),
      key: "toFacility",
      grow: 1.2,
      minWidth: "160px",
      sortable: true,
    },
    {
      // Not sortable: "Staff" vs "Warehouse" vs "Facility" is inferred here
      // from whether the facility API knew the id, so no stored field orders it.
      label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_TYPE),
      key: "type",
      grow: 0.6,
      minWidth: "100px",
      sortable: false,
    },
    {
      // Not sortable: resolved against the campaign boundary hierarchy in the
      // browser, so the server has nothing to sort on.
      label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_BOUNDARY),
      key: "boundary",
      grow: 1.2,
      minWidth: "160px",
      sortable: false,
    },
    {
      label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_COMMODITY),
      key: "commodity",
      grow: 0.6,
      minWidth: "100px",
      sortable: true,
    },
    {
      label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_QUANTITY),
      key: "quantity",
      grow: 0.6,
      minWidth: "100px",
      sortable: true,
    },
    {
      label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_STATUS),
      key: "displayStatus",
      grow: 0.8,
      minWidth: "120px",
      sortable: true,
    },
  ];

  // Stock Summary List tab. The facility search is sent as §3.4
  // `facilitySearchText`, so it narrows the facilities the server returns
  // rather than hiding rows from a page that has already arrived.
  const summaryFilteredData = facilityStockSummaryRows;

  /**
   * Every column has `sortable: false`, deliberately.
   *
   * §3.4 returns facilities in a fixed A-to-Z order and exposes no sort field.
   * A sort control here could only reorder the facilities on the current page,
   * which would read as a sort of the whole list and is not one. This is a
   * visible regression from the old client-side sorting and is on the list of
   * changes needing product sign-off.
   */
  const summaryColumns = [
    { label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_CHILD_FACILITY),      key: "facilityName",      grow: 1.5, minWidth: "180px", sortable: false },
    { label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_TYPE),                key: "facilityType",      grow: 0.8, minWidth: "120px", sortable: false },
    { label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_BOUNDARY),            key: "boundary",          grow: 1.2, minWidth: "160px", sortable: false },
    { label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_BOUNDARY_HIERARCHY),  key: "boundaryHierarchy", grow: 2.5, minWidth: "280px", sortable: false },
    { label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_COMMODITY),           key: "commodity",         grow: 0.8, minWidth: "120px", sortable: false },
    { label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_TOTAL_RECEIVED), key: "totalReceived", grow: 0.7, minWidth: "110px", sortable: false },
    { label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_TOTAL_ACCEPTED), key: "totalAccepted", grow: 0.7, minWidth: "110px", sortable: false },
    { label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_TOTAL_ISSUED),   key: "totalIssued",   grow: 0.7, minWidth: "110px", sortable: false },
    { label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_TOTAL_RETURNED), key: "totalReturned", grow: 0.7, minWidth: "110px", sortable: false },
    { label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_IN_TRANSIT_IN),  key: "totalInTransitIn", grow: 0.7, minWidth: "110px", sortable: false },
    { label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_BALANCE),        key: "balance",       grow: 0.7, minWidth: "110px", sortable: false },
  ];

  const summaryCellRenderer = {
    facilityName: (row) => (
      // Second line: the login name for staff who have one, else the id.
      // Never repeat the first line - a screen reader would read it twice.
      <div>
        <div>{row.facilityName}</div>
        <div style={{ fontSize: "0.75rem", color: "#505A5F" }}>
          {row.staffName && row.staffName !== row.facilityName ? row.staffName : row.facilityId}
        </div>
      </div>
    ),
    totalReceived: (row) => <span className="cm-cell-stock">{row.totalReceived?.toLocaleString()}</span>,
    totalAccepted: (row) => <span className="cm-cell-stock">{row.totalAccepted?.toLocaleString()}</span>,
    totalIssued:   (row) => <span className="cm-cell-stock">{row.totalIssued?.toLocaleString()}</span>,
    totalReturned: (row) => <span className="cm-cell-stock">{row.totalReturned?.toLocaleString()}</span>,
    // Stock on the way in but not yet accepted (§3.3 totalInTransitIn, added by
    // the backend at our request). It is what makes a low balance explicable.
    totalInTransitIn: (row) => <span className="cm-cell-stock">{row.totalInTransitIn?.toLocaleString()}</span>,
    balance: (row) => {
      // A dash here means one of two things:
      //   negative availability -> a shortfall, show it in the deficit style
      //   noMeasuresMatched     -> no total was worked out, so plain text
      // Only the first is a real shortfall.
      const unverified = typeof row.balance !== "number";
      const isDeficit = unverified && !summaryNoMeasures;
      return (
        <span className={`cm-cell-stock${isDeficit ? " cm-balance-negative" : ""}`}>
          {unverified ? row.balance : row.balance.toLocaleString()}
        </span>
      );
    },
  };

  /**
   * Generic XLSX export — accepts any data array + column definitions.
   *
   * Unchanged by the migration: it writes whatever rows it is handed. What
   * changed is where those rows come from. Under cursor paging the table holds
   * one page, so the callers below now walk the cursor to the end first (§5)
   * rather than passing the page on screen, which would have produced a file
   * named for the whole list while containing a fraction of it.
   */
  const exportTableToXlsx = useCallback((data, exportColumns, sheetName, fileName) => {
    if (!data?.length) return;
    try {
      const XLSXStyle = require("xlsx-js-style");
      const timestamp = new Date().toISOString().split("T")[0];

      const headerStyle = {
        font: { bold: true, color: { rgb: "000000" }, sz: 11 },
        fill: { fgColor: { rgb: "93C47D" } },
        alignment: { horizontal: "center", vertical: "center", wrapText: true },
        border: {
          top: { style: "thin", color: { rgb: "000000" } },
          bottom: { style: "thin", color: { rgb: "000000" } },
          left: { style: "thin", color: { rgb: "000000" } },
          right: { style: "thin", color: { rgb: "000000" } },
        },
      };

      const headerRow = exportColumns.map((col) => ({ v: col.label, t: "s", s: headerStyle }));

      const dataRows = data.map((row) =>
        exportColumns.map((col) => ({
          v: row[col.key] !== undefined && row[col.key] !== null ? String(row[col.key]) : "N/A",
          t: "s",
          s: { alignment: { wrapText: true, vertical: "top" } },
        }))
      );

      const ws = XLSXStyle.utils.aoa_to_sheet([headerRow, ...dataRows]);
      ws["!cols"] = exportColumns.map(() => ({ wch: 22 }));
      ws["!freeze"] = { xSplit: 0, ySplit: 1 };

      const wb = XLSXStyle.utils.book_new();
      XLSXStyle.utils.book_append_sheet(wb, ws, sheetName);
      XLSXStyle.writeFile(wb, `${fileName}_${timestamp}.xlsx`);
    } catch (err) {
      console.error("XLSX export error:", err);
    }
  }, []);

  /**
   * Transaction List export (§5).
   *
   * Walks the cursor to the end rather than writing the page on screen. The
   * same filters, sort and search the table is showing are passed through, so
   * the file matches what the user is looking at.
   *
   * Nothing is written if any page fails: a short file that looks complete is
   * worse than no file, because the user cannot tell the difference.
   */
  const handleExcelDownload = useCallback(async () => {
    const label = t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_TRANSACTION_LIST);
    try {
      const { cancelled, rows } = await exportRecords({
        sort,
        termFilters: recordTermFilters,
        rangeFilters,
        facilityFilter: recordFacilityFilter,
        searchText: debouncedSearch,
      });
      if (cancelled) return;
      if (!rows.length) {
        setShowToast({ key: "info", label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_NO_STOCK_DATA_FOUND) });
        return;
      }
      exportTableToXlsx(
        rows.map((stock) => transformRecordForExport(stock)),
        columns.filter((col) => col.key !== "action"),
        label,
        label
      );
    } catch (error) {
      console.error("Transaction list export failed:", error);
      setShowToast({ key: "error", label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_EXPORT_FAILED) });
    }
  }, [
    exportRecords,
    sort,
    recordTermFilters,
    rangeFilters,
    recordFacilityFilter,
    debouncedSearch,
    transformRecordForExport,
    columns,
    exportTableToXlsx,
    t,
  ]);

  /** Stock Summary List export (§5). Pages by facility, same rules as above. */
  const handleSummaryExport = useCallback(async () => {
    const label = t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_STOCK_SUMMARY_LIST);
    try {
      const { cancelled, rows, noMeasuresMatched, facilities } = await exportFacilityStock({
        rootFacilityIds: ownFacilityIdList,
        includeRoots: false,
        facilitySearchText: debouncedSummarySearch,
        dateRange,
      });
      if (cancelled) return;
      if (!rows.length) {
        setShowToast({ key: "info", label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_NO_STOCK_DATA_FOUND) });
        return;
      }
      // If the totals could not be worked out, write dashes in the file too.
      // Zeros in a spreadsheet outlive any warning shown on screen.
      if (noMeasuresMatched) {
        setShowToast({ key: "warning", label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_NO_MEASURES_MATCHED) });
      }
      // The export walked every page, so it knows more areas than the screen.
      const boundaryByFacility = {};
      (facilities || []).forEach((facility) => {
        if (!facility) return;
        const id = facility.facilityId || facility.id;
        const bhc = facility.boundaryHierarchyCode || facility.boundaryHierarchy;
        if (id && bhc && !boundaryByFacility[id]) boundaryByFacility[id] = bhc;
      });

      exportTableToXlsx(
        rows.map((row) =>
          transformFacilityRowForExport(row, {
            noMeasures: !!noMeasuresMatched,
            boundaryByFacility,
          })
        ),
        summaryColumns,
        label,
        label
      );
    } catch (error) {
      console.error("Stock summary export failed:", error);
      setShowToast({ key: "error", label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_EXPORT_FAILED) });
    }
  }, [
    exportFacilityStock,
    ownFacilityIdList,
    debouncedSummarySearch,
    dateRange,
    transformFacilityRowForExport,
    summaryColumns,
    exportTableToXlsx,
    t,
  ]);

  // Share options - DSS pattern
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
      const title = t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_STOCK_SUMMARY);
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

  const getStatusTagType = (status) => {
    const typeMap = {
      Completed: "success",
      "In-Transit": "warning",
      Rejected: "error",
      Lost: "error",
      Damaged: "error",
    };
    return typeMap[status] || "monochrome";
  };

  const customCellRenderer = {
    warehouseName: (row) => (
      <div>
        <div>{row.warehouseName}</div>
        <div style={{ fontSize: "0.75rem", color: "#505A5F" }}>{row.fromFacilityId}</div>
      </div>
    ),
    toFacility: (row) => (
      <div>
        <div>{row.toFacility}</div>
        <div style={{ fontSize: "0.75rem", color: "#505A5F" }}>{row.toFacilityId}</div>
      </div>
    ),
    quantity: (row) => (
      <span className="cm-cell-stock">
        {row.quantity?.toLocaleString()}
      </span>
    ),
    displayStatus: (row) => (
      <Tag label={row.displayStatus} type={getStatusTagType(row.displayStatus)} showIcon={false} stroke={false} />
    ),
  };

  const handleSearch = (e) => {
    const value = e.target.value;
    setSearchQuery(clampSearchText(value));
  };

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
    refetchBalances();
    refetchSummary();
  }, [refreshToken]);

  // The §3.4 list is only fetched when its sub-tab is open, so it must not gate
  // the first paint of the Transaction List.
  const allLoading =
    recordsLoading ||
    balancesLoading ||
    facilitiesLoading ||
    projectFacilitiesLoading ||
    variantsLoading ||
    productsLoading ||
    (activeSubTab === "stockSummary" && summaryLoading);

  if (allLoading) {
    return <Loader page={true} variant={"PageLoader"} />;
  }

  // §3.1 paging is by cursor: no page N to jump to and no last page to seek.
  const cursorPagination = {
    pageIndex,
    pageSize,
    total: recordsTotal,
    canNext,
    canPrev,
    onNext: goNext,
    onPrev: goPrev,
    onPageSizeChange: (next) => {
      setPageSize(next);
      goFirst();
    },
    onSortChange: handleSortChange,
    isFetching: recordsFetching,
  };

  // §3.4 has its own cursor and counts FACILITIES per page, not rows: one
  // facility with three products is three rows. The default range arithmetic
  // would therefore describe a wider span than the page it is labelling, so the
  // label is supplied explicitly and counts facilities. It offers no sort
  // field, and no page-size choice, so neither callback is wired up.
  const facilitiesOnPage = new Set(summaryFilteredData.map((row) => row.facilityId)).size;
  const summaryFirstFacility = facilitiesOnPage === 0 ? 0 : summaryPageIndex * FACILITY_PAGE_SIZE + 1;
  const summaryLastFacility = facilitiesOnPage === 0 ? 0 : summaryFirstFacility + facilitiesOnPage - 1;
  const summaryRangeLabel =
    typeof totalFacilities === "number"
      ? `${summaryFirstFacility}-${summaryLastFacility} / ${totalFacilities}`
      : `${summaryFirstFacility}-${summaryLastFacility}`;

  const summaryCursorPagination = {
    pageIndex: summaryPageIndex,
    pageSize: FACILITY_PAGE_SIZE,
    total: totalFacilities,
    rangeLabel: summaryRangeLabel,
    canNext: summaryCanNext,
    canPrev: summaryCanPrev,
    onNext: summaryGoNext,
    onPrev: summaryGoPrev,
    isFetching: summaryFetching,
  };


  return (
    <div ref={fullPageRef}>
      <DataSyncCard
        items={[
          { label: "HCM_TOTAL_WAREHOUSES", value: dataSyncStats.total },
          { label: "HCM_TOTAL_WH_MANAGERS_SYNCED", value: dataSyncStats.synced },
          { label: "HCM_SYNC_RATE", value: dataSyncStats.syncRate },
        ]}
      />

      {/* §2.4: a refused balances query must not leave the cards showing zeros,
          which would read as "this facility holds nothing". */}
      {!isTopLevel && balancesFailed && (
        <CommodityDataState failure={balancesFailure} errorCode={balancesErrorCode} onRetry={refetchBalances} />
      )}

      {!isTopLevel && !balancesFailed && (
        <CommodityDataWarnings
          productsDropped={balanceProductsDropped}
          facilitiesDropped={balanceFacilitiesDropped}
          noMeasuresMatched={balanceNoMeasures}
        />
      )}

      {!isTopLevel && commoditySummaries.map((commodity, index) => (
        <SummaryCard
          key={index}
          title="HCM_STOCK_SUMMARY"
          subtitle={commodity.name}
          items={[
            { label: "HCM_TOTAL_RECEIVED", value: commodity.totalReceived },
            { label: "HCM_TOTAL_ACCEPTED", value: commodity.totalAccepted },
            { label: "HCM_TOTAL_ISSUED", value: commodity.totalIssued },
            { label: "HCM_TOTAL_RETURNED", value: commodity.totalReturned },
            // Stock on the way in. Added by the backend at our request so that
            // a low balance has a visible explanation.
            { label: "HCM_IN_TRANSIT_IN", value: commodity.totalInTransitIn },
            { label: "HCM_BALANCE", value: commodity.balance },
          ]}
        />
      ))}


      <div className="digit-dss-switch-tabs" style={{ marginBottom: "8px",width:"100%" }}>
        <div className="digit-dss-switch-tab-wrapper">
          <div
            className={activeSubTab === "transactions" ? "digit-dss-switch-tab-selected" : "digit-dss-switch-tab-unselected"}
            onClick={() => setActiveSubTab("transactions")}
          >
            {t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_TRANSACTION_LIST)}
          </div>
          <div
            className={activeSubTab === "stockSummary" ? "digit-dss-switch-tab-selected" : "digit-dss-switch-tab-unselected"}
            onClick={() => setActiveSubTab("stockSummary")}
          >
            {t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_STOCK_SUMMARY_LIST)}
          </div>
        </div>
      </div>

      {activeSubTab === "transactions" && (
        <GenericChart
          header={""}
          showSearch={true}
          className={"digit-stock-transactions-summary-tab"}
          subHeader={""}
          onChange={handleSearch}
          exportButton={
            <div style={{ display: "flex", gap: "8px" }}>
              {!isCompleted && userOwnFacilityId && (
                <Button
                  type="button"
                  variation="secondary"
                  label={t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_SHIP_COMMODITY)}
                  icon="Add"
                  onClick={() => setShipmentFacility({ id: userOwnFacilityId, name: facilityNameMap[userOwnFacilityId] || "", productVariantId: undefined })}
                  size="medium"
                />
              )}
              {filteredData.length > 0 && (
                <Button
                  type="button"
                  variation="secondary"
                  label={
                    isExporting
                      ? `${t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_EXPORTING)}${
                          exportProgress ? ` (${exportProgress.fetched})` : ""
                        }`
                      : t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_EXPORT_XLSX)
                  }
                  icon="FileDownload"
                  onClick={handleExcelDownload}
                  isDisabled={isExporting}
                  size="medium"
                />
              )}
            </div>
          }
        >
          {recordsHaveFailed ? (
            <CommodityDataState
              failure={recordsFailure}
              errorCode={recordsErrorCode}
              onRetry={refetchRecords}
            />
          ) : (
            <ReusableTableWrapper
              data={filteredData}
              columns={columns}
              isLoading={false}
              noDataMessage="HCM_NO_STOCK_DATA_FOUND"
              pagination={true}
              paginationRowsPerPageOptions={[10, 20, 50, 100]}
              customCellRenderer={customCellRenderer}
              enableExcelDownload={false}
              excelFileName="stock_transactions"
              className=""
              headerClassName=""
              cursorPagination={cursorPagination}
            />
          )}
        </GenericChart>
      )}

      {activeSubTab === "stockSummary" && (
        <GenericChart
          header={""}
          showSearch={true}
          className={"digit-stock-transactions-summary-tab"}
          subHeader={""}
          onChange={(e) => setSummarySearchQuery(clampSearchText(e.target.value))}
          exportButton={
            summaryFilteredData.length > 0 ? (
              <Button
                type="button"
                variation="secondary"
                label={
                  isExporting
                    ? `${t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_EXPORTING)}${
                        exportProgress ? ` (${exportProgress.fetched})` : ""
                      }`
                    : t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_EXPORT_XLSX)
                }
                icon="FileDownload"
                onClick={handleSummaryExport}
                isDisabled={isExporting}
                size="medium"
              />
            ) : null
          }
        >
          {summaryHasFailed ? (
            <CommodityDataState
              failure={summaryFailure}
              errorCode={summaryErrorCode}
              onRetry={refetchSummary}
            />
          ) : (
            <>
              {/* facilityScopeComplete goes false only above 500,000 distinct
                  sender/receiver pairs, where facilities may genuinely be
                  missing from the list and the user has to be told. */}
              <CommodityDataWarnings
                productsDropped={summaryProductsDropped}
                facilitiesDropped={summaryFacilitiesDropped}
                facilityScopeComplete={facilityScopeComplete}
                noMeasuresMatched={summaryNoMeasures}
              />
              <ReusableTableWrapper
                data={summaryFilteredData}
                columns={summaryColumns}
                isLoading={false}
                noDataMessage="HCM_NO_STOCK_DATA_FOUND"
                pagination={true}
                paginationRowsPerPageOptions={[FACILITY_PAGE_SIZE]}
                customCellRenderer={summaryCellRenderer}
                enableExcelDownload={false}
                excelFileName="stock_summary"
                className=""
                headerClassName=""
                cursorPagination={summaryCursorPagination}
              />
            </>
          )}
        </GenericChart>
      )}

      {shipmentFacility && (
        <CommodityShipmentPopup
          tenantId={tenantId}
          campaignId={campaignId}
          campaignNumber={campaignNumber}
          projectId={projectId}
          fromFacility={shipmentFacility}
          selectedCommodity={shipmentFacility.productVariantId}
          productVariants={productVariantList}
          warehouseStock={facilityStockMap[shipmentFacility.id] || {}}
          warehouseInTransit={facilityInTransitMap[shipmentFacility.id] || {}}
          stockCheckFailed={balancesFailed}
          isTopLevel={isTopLevel}
          onClose={() => setShipmentFacility(null)}
          onSuccess={(createdIds) => {
            setShipmentFacility(null);
            setShowToast({ key: "success", label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_SHIPMENT_CREATED_SUCCESS) });
            // The write has landed; only the read lags (§4.1, 30-60s). Poll the
            // index for the new records rather than refetching once after two
            // seconds and hoping, which is what used to leave a shipment
            // invisible until the user refreshed the page by hand.
            if (createdIds && createdIds.length) {
              waitForRecords(createdIds, (rows) =>
                createdIds.every((id) => rows.some((row) => row.id === id))
              ).then((seen) => {
                refetchRecords();
                refetchBalances();
                if (!seen) {
                  setShowToast({
                    key: "info",
                    label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_SHIPMENT_SYNC_TIMEOUT),
                  });
                }
              });
              return;
            }
            // No ids came back, so there is nothing to poll for. Ask again
            // shortly and accept that the list may trail the write.
            setTimeout(() => {
              refetchRecords();
              refetchBalances();
            }, 2000);
          }}
        />
      )}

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

export default StockSummaryTab;