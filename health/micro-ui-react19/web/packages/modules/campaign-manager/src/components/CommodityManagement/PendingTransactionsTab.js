import React, { useState, useMemo, useCallback, useRef, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Loader, Button, Toast, PopUp, TextArea } from "@egovernments/digit-ui-components";
import ReusableTableWrapper from "./ReusableTableWrapper";
import GenericChart from "./GenericChart";
import UserDetails from "./UserDetails";
import CommodityDataState from "./CommodityDataState";
import getProjectServiceUrl from "../../utils/getProjectServiceUrl";
import { I18N_KEYS } from "../../utils/i18nKeyConstants";
import usePaginatedSearch from "../../hooks/usePaginatedSearch";
import useStockRecords from "../../hooks/useStockRecords";
import useStockIndexSync from "../../hooks/useStockIndexSync";
import { SORT_FIELDS, TERM_FIELDS, isStockAlreadyActioned, resolveTransactionName } from "../../utils/commodityApi";

/** §5 — do not send a search on every keystroke. */
const SEARCH_DEBOUNCE_MS = 400;

/**
 * Column key -> §3.1 sort field. Every column of this table has a backing field,
 * so all of them stay sortable; sorting is now done by the server.
 *
 * `sentFrom` is "Returned by". For a RETURNED record `facilityName` is the
 * facility sending the stock back, which is exactly that column — the same raw
 * field means the dispatcher on the Stock Summary list, so the mapping is not
 * transferable between tabs.
 */
const SORT_FIELD_BY_COLUMN = {
  trn: SORT_FIELDS.recordId,
  creationDate: SORT_FIELDS.createdTime,
  sentFrom: SORT_FIELDS.facilityName,
  sentTo: SORT_FIELDS.transactingFacilityName,
  createdBy: SORT_FIELDS.nameOfUser,
  commodity: SORT_FIELDS.productName,
  quantity: SORT_FIELDS.quantity,
};

const PendingTransactionsTab = ({
  campaignNumber,
  tenantId,
  campaignId,
  projectId,
  userBoundary,
  isTopLevel,
  actionedStockIds,
  onStockActioned,
  onStockSettled,
  refreshToken,
}) => {
  const { t } = useTranslation();
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [pageSize, setPageSize] = useState(10);
  const [showToast, setShowToast] = useState(null);
  // stockId -> "accept" | "reject". A plain Set recorded only *that* a row was
  // busy, so both buttons read the same flag and both showed "Updating…".
  const [updatingIds, setUpdatingIds] = useState(() => new Map());
  const [acceptPopup, setAcceptPopup] = useState(null); // { stockId }
  const [rejectPopup, setRejectPopup] = useState(null); // { stockId }
  const [rejectComment, setRejectComment] = useState("");

  // IDs that must not be submitted twice: either in flight, or already done.
  // A ref rather than state so the check is immediate — state updates are batched,
  // so two clicks in the same tick would both read the same stale set.
  const lockedIdsRef = useRef(new Set());

  // Fetch project facilities using the selected project (passed from CommodityDashboard)
  const projectFacilityCriteria = useMemo(
    () => ({
      url: `${getProjectServiceUrl()}/facility/v1/_search`,
      params: { tenantId },
      body: { ProjectFacility: { projectId: [projectId] } },
      dataKey: "ProjectFacilities",
      config: {
        enabled: !!projectId && !!tenantId,
        select: (data) => {
          const ids = new Set();
          (data?.ProjectFacilities || []).forEach((pf) => {
            if (pf.facilityId) ids.add(pf.facilityId);
          });
          return ids;
        },
      },
    }),
    [tenantId, projectId]
  );
  const { data: projectFacilityIds = new Set(), isLoading: projectFacilitiesLoading } =
    usePaginatedSearch(projectFacilityCriteria);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  /**
   * §3.1 — the backend applies these filters, so the browser no longer sees
   * records it is going to throw away.
   *
   * Deliberately NO rangeFilters. §2.3 makes Pending Returns the one exception
   * to the date rule: createdTime comes from the mobile device's clock, and a
   * phone that is a few days out would otherwise drop a return outside the
   * selected window and off this screen entirely — a return nobody can action.
   */
  const termFilters = useMemo(() => {
    const filters = {
      [TERM_FIELDS.stockEntryType]: "RETURNED",
      [TERM_FIELDS.status]: "IN_TRANSIT",
    };
    // A user with no own facility sees every pending return, same as today.
    if (projectFacilityIds.size > 0) {
      filters[TERM_FIELDS.transactingFacilityId] = [...projectFacilityIds];
    }
    return filters;
  }, [projectFacilityIds]);

  const [sort, setSort] = useState({ field: SORT_FIELDS.createdTime, order: "desc" });

  const handleSortChange = useCallback((columnKey, direction) => {
    const field = SORT_FIELD_BY_COLUMN[columnKey];
    // A column with no backing field must not silently sort one page only.
    if (!field) return;
    setSort({ field, order: direction === "desc" ? "desc" : "asc" });
  }, []);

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
    queryName: "commodityPendingReturns",
    pageSize,
    sort,
    termFilters,
    searchText: debouncedSearch,
    // Wait for the facility scope: calling first would briefly show every
    // facility's returns before narrowing to the user's own.
    enabled: !projectFacilitiesLoading,
  });

  const { waitForRecords } = useStockIndexSync({ campaignNumber, tenantId });

  // §4.3 — look up names only for what is on this page, not the whole campaign.
  const { facilityIds, productVariantIds } = useMemo(() => {
    const fIds = new Set();
    const pvIds = new Set();
    records.forEach((stock) => {
      if (stock.senderId) fIds.add(stock.senderId);
      if (stock.receiverId) fIds.add(stock.receiverId);
      if (stock.productVariantId) pvIds.add(stock.productVariantId);
    });
    return { facilityIds: [...fIds], productVariantIds: [...pvIds] };
  }, [records]);

  // Fetch facility details
  const facilitySearchCriteria = useMemo(
    () => ({
      url: `/facility/v1/_search`,
      params: { tenantId },
      body: { Facility: { id: facilityIds } },
      dataKey: "Facilities",
      config: {
        enabled: !!facilityIds.length && !!tenantId,
        select: (data) => {
          const nameMap = {};
          (data?.Facilities || []).forEach((f) => {
            if (f.id) nameMap[f.id] = f.name || f.id;
          });
          const nameCount = {};
          Object.values(nameMap).forEach((name) => {
            nameCount[name] = (nameCount[name] || 0) + 1;
          });
          Object.entries(nameMap).forEach(([id, name]) => {
            if (nameCount[name] > 1) {
              const shortId = id.split("-").pop();
              nameMap[id] = `${name} (${shortId})`;
            }
          });
          return nameMap;
        },
      },
    }),
    [tenantId, facilityIds]
  );
  const { data: facilityNameMap = {}, isLoading: facilitiesLoading } =
    usePaginatedSearch(facilitySearchCriteria);

  // Fetch product variants
  const variantSearchCriteria = useMemo(
    () => ({
      url: `/product/variant/v1/_search`,
      params: { tenantId, limit: productVariantIds.length || 10, offset: 0 },
      body: { ProductVariant: { id: productVariantIds } },
      config: {
        enabled: !!productVariantIds.length && !!tenantId,
        select: (data) => data?.ProductVariant || [],
      },
    }),
    [tenantId, productVariantIds]
  );
  const { data: productVariants = [], isLoading: variantsLoading } =
    Digit.Hooks.useCustomAPIHook(variantSearchCriteria);

  // Fetch products by productIds from variants
  const productIds = useMemo(() => {
    return [...new Set(productVariants.map((v) => v.productId).filter(Boolean))];
  }, [productVariants]);
  const productSearchCriteria = useMemo(
    () => ({
      url: `/product/v1/_search`,
      params: { tenantId, limit: productIds.length || 10, offset: 0 },
      body: { Product: { id: productIds } },
      config: {
        enabled: !!productIds.length && !!tenantId,
        select: (data) => data?.Product || [],
      },
    }),
    [tenantId, productIds]
  );
  const { data: products = [], isLoading: productsLoading } =
    Digit.Hooks.useCustomAPIHook(productSearchCriteria);

  // Build product name map: variantId -> "ProductName - Variation"
  const productNameMap = useMemo(() => {
    const map = {};
    productVariants.forEach((variant) => {
      const product = products.find((p) => p.id === variant.productId);
      const name = product?.name || "";
      const variation = variant?.variation || "";
      map[variant.id] =
        name && variation
          ? `${name} - ${variation}`
          : name || variation || variant.sku || variant.id;
    });
    return map;
  }, [productVariants, products]);

  /**
   * The RETURNED / IN_TRANSIT / own-facility filtering now happens server-side
   * (see termFilters above), so this only shapes rows for display.
   *
   * The one filter left is local by necessity: a row the user has just actioned
   * should disappear at once, but the search store trails the stock service by
   * 30-60 seconds (§4.1) and will keep reporting it as pending until it catches
   * up. What the user just did is the better answer in that window.
   */
  const tableData = useMemo(() => {
    if (!records.length) return [];
    return records
      .filter((stock) => !(actionedStockIds && actionedStockIds.has(stock.id)))
      .map((stock) => {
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

        const productName =
          productNameMap[stock?.productVariantId] ||
          stock?.additionalFields?.fields?.find((f) => f.key === "productName")
            ?.value ||
          "Unknown";

        return {
          stockId: stock.id,
          trn: stock.id || "N/A",
          creationDate,
          createdTime: createdTime || 0,
          sentFrom:
            resolveTransactionName(facilityNameMap[stock?.senderId], stock?.senderName, stock?.senderId),
          // §3.1 sends no `facilities[]`; the record carries the only name
          // there is for a facility outside the facility API lookup.
          sentTo:
            resolveTransactionName(facilityNameMap[stock?.receiverId], stock?.receiverName, stock?.receiverId),
          senderId: stock?.senderId || "",
          receiverId: stock?.receiverId || "",
          nameOfUser: stock?.nameOfUser || "",
          userName: stock?.userName || "",
          createdBy: stock?.auditDetails?.createdBy || "N/A",
          commodity: productName,
          quantity: stock?.quantity || 0,
        };
      });
    // No local re-sort: the server returns the page already ordered by the
    // `sort` sent with the request, and re-sorting here would only reorder the
    // current page against itself.
  }, [records, facilityNameMap, productNameMap, actionedStockIds]);

  // Accept or Reject a pending return transaction
  const handleAction = useCallback(
    async (stockId, action, comments) => {
      if (!stockId) return;
      if (lockedIdsRef.current.has(stockId)) return;
      lockedIdsRef.current.add(stockId);
      setUpdatingIds((prev) => new Map(prev).set(stockId, action));

      try {
        // Step 1: Search for the full stock object by ID
        const searchResponse = await Digit.CustomService.getResponse({
          url: `/stock/v1/_search`,
          params: { tenantId, limit: 1, offset: 0 },
          body: {
            Stock: { id: [stockId] },
          },
        });

        const stockObject = searchResponse?.Stock?.[0];
        if (!stockObject) {
          // Nothing was written, so let the user try again.
          lockedIdsRef.current.delete(stockId);
          setShowToast({
            key: "error",
            label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_STOCK_RECORD_NOT_FOUND),
          });
          return;
        }

        // Step 2: Update the status in additionalFields from IN_TRANSIT to ACCEPTED/REJECTED
        const newStatus = action === "accept" ? "ACCEPTED" : "REJECTED";
        let updatedFields = (stockObject.additionalFields?.fields || []).map(
          (field) => {
            if (field.key === "status") {
              return { ...field, value: newStatus };
            }
            return field;
          }
        );

        // Step 2b: Add comments to additionalFields if provided
        if (comments?.trim()) {
          const hasComments = updatedFields.some((f) => f.key === "comments");
          if (hasComments) {
            updatedFields = updatedFields.map((f) =>
              f.key === "comments" ? { ...f, value: comments.trim() } : f
            );
          } else {
            updatedFields.push({ key: "comments", value: comments.trim() });
          }
        }

        const updatedStock = {
          ...stockObject,
          additionalFields: {
            ...stockObject.additionalFields,
            fields: updatedFields,
          },
        };

        // Step 3: Call stock update API
        await Digit.CustomService.getResponse({
          url: `/stock/v1/_update`,
          params: {},
          body: {
            Stock: updatedStock,
          },
        });

        // Hide the row now. The write is done, but the index can take a few
        // seconds to agree, and until then the row would sit here with both
        // buttons live. The ID stays locked, so it cannot be actioned again.
        if (onStockActioned) onStockActioned(stockId);

        setShowToast({
          key: "success",
          label:
            action === "accept"
              ? t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_RETURN_ACCEPTED_SUCCESS)
              : t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_RETURN_REJECTED_SUCCESS),
        });

        // The row has already gone from the list, so this is not what makes the
        // screen correct — it is what makes the server agree. One refetch after
        // 2 seconds used to race the indexing pipeline and lose; poll until the
        // status actually changes, then refresh (§3.1, §4.1).
        waitForRecords([stockId], (rows) =>
          rows.some((row) => row.id === stockId && row.status !== "IN_TRANSIT")
        ).then((seen) => {
          if (seen) {
            // The index now reports the record as settled, so the server is the
            // source of truth again and the local hide can be released (§5).
            // The poll is what confirms it: this screen's own query filters to
            // IN_TRANSIT, so a settled record simply stops appearing, and mere
            // absence is not proof — a page that momentarily omits a row would
            // otherwise un-hide a row the user has already actioned.
            if (onStockSettled) onStockSettled([stockId]);
            refetchRecords();
          } else {
            // 60 seconds and the index still disagrees. Say so rather than
            // leaving the user to wonder whether the action took.
            setShowToast({
              key: "info",
              label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_SHIPMENT_SYNC_TIMEOUT),
            });
          }
        });
      } catch (error) {
        console.error("Stock update error:", error);

        // The write endpoint stamps every failure `VALIDATION_ERROR`, so the
        // name that matters sits in the message text (see stockWriteErrorCode).
        // INVALID_STOCK_STATUS_CHANGE means somebody already accepted or
        // rejected this return; MISMATCHED_ROW_VERSION means somebody changed
        // it after this screen loaded. Either way the row here is stale, so it
        // stays locked — retrying would only write the same stale row again —
        // and the list is refreshed to show what the return actually became.
        if (isStockAlreadyActioned(error)) {
          if (onStockActioned) onStockActioned(stockId);
          setShowToast({
            key: "warning",
            label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_RETURN_ALREADY_ACTIONED),
          });
          refetchRecords();
        } else {
          // A genuine failure: nothing was written, or we cannot tell. Unlock
          // so the user can retry — the same action writes the same status.
          lockedIdsRef.current.delete(stockId);
          setShowToast({
            key: "error",
            label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_STOCK_UPDATE_FAILED),
          });
        }
      } finally {
        setUpdatingIds((prev) => {
          const next = new Map(prev);
          next.delete(stockId);
          return next;
        });
      }
    },
    [tenantId, t, onStockActioned, onStockSettled, waitForRecords, refetchRecords]
  );

  // Open accept confirmation popup
  const handleAcceptClick = useCallback((stockId) => {
    setAcceptPopup({ stockId });
  }, []);

  // Confirm acceptance
  const handleAcceptConfirm = useCallback(() => {
    if (!acceptPopup?.stockId) return;
    handleAction(acceptPopup.stockId, "accept");
    setAcceptPopup(null);
  }, [acceptPopup, handleAction]);

  // Open reject popup
  const handleRejectClick = useCallback((stockId) => {
    setRejectComment("");
    setRejectPopup({ stockId });
  }, []);

  // Confirm rejection with mandatory comments
  const handleRejectConfirm = useCallback(() => {
    if (!rejectPopup?.stockId || !rejectComment.trim()) return;
    handleAction(rejectPopup.stockId, "reject", rejectComment);
    setRejectPopup(null);
    setRejectComment("");
  }, [rejectPopup, rejectComment, handleAction]);

  const columns = [
    { label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_TRN), key: "trn", grow: 1, minWidth: "120px", sortable: true },
    { label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_CREATION_DATE), key: "creationDate", grow: 1.5, minWidth: "200px", sortable: true },
    { label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_RETURNED_BY), key: "sentFrom", grow: 1, minWidth: "160px", sortable: true },
    { label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_RETURN_TO), key: "sentTo", grow: 1, minWidth: "160px", sortable: true },
    { label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_CREATED_BY), key: "createdBy", grow: 1, sortable: true },
    { label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_COMMODITY), key: "commodity", grow: 0.8, sortable: true },
    { label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_QUANTITY), key: "quantity", grow: 0.6, minWidth: "100px", sortable: true },
    { label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_ACTION), key: "action", grow: 1.5, minWidth: "240px", sortable: false },
  ];

  const customCellRenderer = {
    sentFrom: (row) => (
      <div>
        <div className="cm-cell-link">{row.sentFrom}</div>
        <div style={{ fontSize: "0.75rem", color: "#505A5F" }}>
          {row.senderId}
        </div>
      </div>
    ),
    sentTo: (row) => (
      <div>
        <div className="cm-cell-link">{row.sentTo}</div>
        <div style={{ fontSize: "0.75rem", color: "#505A5F" }}>
          {row.receiverId}
        </div>
      </div>
    ),
    quantity: (row) => (
      <span className="cm-cell-stock">{row.quantity?.toLocaleString()}</span>
    ),
    createdBy: (row) => {
      const displayName = row?.nameOfUser || "";
      const loginName = row?.userName || "";

      if (displayName || loginName) {
        return (
          <div>
            <div>{displayName || loginName}</div>
            {displayName && loginName && (
              <div style={{ fontSize: "0.75rem", color: "#505A5F" }}>{loginName}</div>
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
    action: (row) => {
      // Which action is in flight, not merely that one is. Both buttons stay
      // disabled while either runs; only the label becomes specific, so the
      // user keeps their confirmation of what they chose on a screen where
      // accept and reject are opposites and the row then disappears.
      const updatingAction = updatingIds.get(row.stockId);
      const isUpdating = updatingAction !== undefined;
      return (
        <div style={{ display: "flex", gap: "8px" }}>
          <Button
            type="button"
            variation="primary"
            label={updatingAction === "accept" ? t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_UPDATING) : t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_ACCEPT)}
            onClick={() => handleAcceptClick(row.stockId)}
            isDisabled={isUpdating}
            size="small"
          />
          <Button
            type="button"
            variation="secondary"
            label={updatingAction === "reject" ? t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_UPDATING) : t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_REJECT)}
            onClick={() => handleRejectClick(row.stockId)}
            isDisabled={isUpdating}
            size="small"
          />
        </div>
      );
    },
  };

  const handleSearch = (e) => {
    setSearchQuery(e.target.value);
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
  }, [refreshToken]);

  // The lookup calls only cover the current page now, so they no longer gate
  // first paint on the whole campaign.
  const isLoading =
    recordsLoading ||
    facilitiesLoading ||
    variantsLoading ||
    productsLoading ||
    projectFacilitiesLoading;

  if (isLoading) {
    return <Loader page={true} variant={"PageLoader"} />;
  }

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
    <div>
      <GenericChart
        header={t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_PENDING_RETURNS)}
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
            noDataMessage="HCM_NO_PENDING_RETURNS"
            pagination={true}
            paginationRowsPerPageOptions={[10, 20, 50, 100]}
            customCellRenderer={customCellRenderer}
            enableExcelDownload={false}
            excelFileName="pending_transactions"
            className=""
            headerClassName=""
            cursorPagination={cursorPagination}
          />
        )}
      </GenericChart>

      {acceptPopup && (
        <PopUp
          type="alert"
          alertHeading={t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_ACCEPT_RETURN)}
          alertMessage={t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_CONFIRM_ACCEPT_MESSAGE)}
          children={[]}
          onClose={() => setAcceptPopup(null)}
          onOverlayClick={() => setAcceptPopup(null)}
          equalWidthButtons={true}
          footerChildren={[
            <Button
              key="cancel"
              type="button"
              size="large"
              variation="secondary"
              label={t(I18N_KEYS.COMPONENTS.HCM_CANCEL)}
              onClick={() => setAcceptPopup(null)}
            />,
            <Button
              key="confirm"
              type="button"
              size="large"
              variation="primary"
              label={t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_CONFIRM_ACCEPT)}
              onClick={handleAcceptConfirm}
            />,
          ]}
          style={{ maxWidth: "500px" }}
        />
      )}

      {rejectPopup && (
        <PopUp
          type="default"
          heading={t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_REJECT_RETURN)}
          children={[]}
          onClose={() => {
            setRejectPopup(null);
            setRejectComment("");
          }}
          onOverlayClick={() => {
            setRejectPopup(null);
            setRejectComment("");
          }}
          equalWidthButtons={true}
          footerChildren={[
            <Button
              key="cancel"
              type="button"
              size="large"
              variation="secondary"
              label={t(I18N_KEYS.COMPONENTS.HCM_CANCEL)}
              onClick={() => {
                setRejectPopup(null);
                setRejectComment("");
              }}
            />,
            <Button
              key="reject"
              type="button"
              size="large"
              variation="primary"
              label={t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_CONFIRM_REJECT)}
              onClick={handleRejectConfirm}
              isDisabled={!rejectComment.trim()}
            />,
          ]}
          style={{ maxWidth: "500px" }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            <label style={{ fontWeight: 700, fontSize: "1rem" }}>
              {t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_COMMENTS)} <span style={{ color: "#B91900" }}>*</span>
            </label>
            <TextArea
              value={rejectComment}
              onChange={(e) => setRejectComment(e.target.value)}
              placeholder={t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_ENTER_COMMENTS)}
              style={{ maxWidth: "100%", minHeight: "100px" }}
            />
          </div>
        </PopUp>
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

export default PendingTransactionsTab;
