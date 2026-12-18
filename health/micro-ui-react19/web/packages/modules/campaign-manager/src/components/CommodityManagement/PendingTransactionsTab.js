import React, { useState, useMemo, useCallback, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Loader, Button, Toast, PopUp, TextArea } from "@egovernments/digit-ui-components";
import ReusableTableWrapper from "./ReusableTableWrapper";
import { applyGenericFilters } from "../../utils/genericFilterUtils";
import GenericChart from "./GenericChart";
import UserDetails from "./UserDetails";
import getProjectServiceUrl from "../../utils/getProjectServiceUrl";
import { I18N_KEYS } from "../../utils/i18nKeyConstants";
import usePaginatedSearch from "../../hooks/usePaginatedSearch";

const PendingTransactionsTab = ({
  rawStockData,
  stockLoading,
  tenantId,
  campaignId,
  projectId,
  userBoundary,
  isTopLevel,
  refetchStockData,
  actionedStockIds,
  onStockActioned,
}) => {
  const { t } = useTranslation();
  const [searchQuery, setSearchQuery] = useState("");
  const [showToast, setShowToast] = useState(null);
  const [updatingIds, setUpdatingIds] = useState(new Set());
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

  // Extract unique facility IDs and product variant IDs from stock data
  const { facilityIds, productVariantIds } = useMemo(() => {
    const stocks = rawStockData || [];
    const fIds = new Set();
    const pvIds = new Set();
    stocks.forEach((stock) => {
      if (stock.senderId) fIds.add(stock.senderId);
      if (stock.receiverId) fIds.add(stock.receiverId);
      if (stock.productVariantId) pvIds.add(stock.productVariantId);
    });
    return { facilityIds: [...fIds], productVariantIds: [...pvIds] };
  }, [rawStockData]);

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

  // Filter: RETURNED + IN_TRANSIT where user's facility is the receiver
  const tableData = useMemo(() => {
    if (!rawStockData?.length) return [];
    return rawStockData
      .filter((stock) => {
        if (stock.stockEntryType !== "RETURNED") return false;
        if (stock.status !== "IN_TRANSIT") return false;
        // Already actioned by this user. The index may still say pending, but
        // what the user just did is the better answer.
        if (actionedStockIds && actionedStockIds.has(stock.id)) return false;
        // Only show where user's facility is the receiver (original sender getting stock back)
        if (projectFacilityIds.size > 0 && !projectFacilityIds.has(stock.receiverId))
          return false;
        return true;
      })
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
            facilityNameMap[stock?.senderId] || stock?.senderId || "N/A",
          sentTo:
            facilityNameMap[stock?.receiverId] || stock?.receiverId || "N/A",
          senderId: stock?.senderId || "",
          receiverId: stock?.receiverId || "",
          nameOfUser: stock?.nameOfUser || "",
          userName: stock?.userName || "",
          createdBy: stock?.auditDetails?.createdBy || "N/A",
          commodity: productName,
          quantity: stock?.quantity || 0,
        };
      })
      .sort((a, b) => (b.createdTime || 0) - (a.createdTime || 0));
  }, [rawStockData, facilityNameMap, productNameMap, projectFacilityIds, actionedStockIds]);

  const filteredData = useMemo(() => {
    if (!tableData?.length) return [];
    return applyGenericFilters(tableData, { searchText: searchQuery });
  }, [tableData, searchQuery]);

  // Accept or Reject a pending return transaction
  const handleAction = useCallback(
    async (stockId, action, comments) => {
      if (!stockId) return;
      if (lockedIdsRef.current.has(stockId)) return;
      lockedIdsRef.current.add(stockId);
      setUpdatingIds((prev) => new Set(prev).add(stockId));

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

        // Refresh the other tabs' totals. The row here has already gone, so this
        // is no longer what makes the list correct.
        if (refetchStockData) {
          setTimeout(() => refetchStockData(), 2000);
        }
      } catch (error) {
        // The write failed, or we cannot tell. Unlock so the user can retry —
        // retrying the same action just writes the same status again.
        lockedIdsRef.current.delete(stockId);
        console.error("Stock update error:", error);
        setShowToast({
          key: "error",
          label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_STOCK_UPDATE_FAILED),
        });
      } finally {
        setUpdatingIds((prev) => {
          const next = new Set(prev);
          next.delete(stockId);
          return next;
        });
      }
    },
    [tenantId, t, refetchStockData, onStockActioned]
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
      const isUpdating = updatingIds.has(row.stockId);
      return (
        <div style={{ display: "flex", gap: "8px" }}>
          <Button
            type="button"
            variation="primary"
            label={isUpdating ? t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_UPDATING) : t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_ACCEPT)}
            onClick={() => handleAcceptClick(row.stockId)}
            isDisabled={isUpdating}
            size="small"
          />
          <Button
            type="button"
            variation="secondary"
            label={isUpdating ? t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_UPDATING) : t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_REJECT)}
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

  const isLoading =
    stockLoading ||
    facilitiesLoading ||
    variantsLoading ||
    productsLoading ||
    projectFacilitiesLoading;

  if (isLoading) {
    return <Loader page={true} variant={"PageLoader"} />;
  }

  return (
    <div>
      <GenericChart
        header={t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_PENDING_RETURNS)}
        showSearch={true}
        className={"digit-stock-transactions-summary-tab"}
        subHeader={""}
        onChange={handleSearch}
      >
        <ReusableTableWrapper
          data={filteredData}
          columns={columns}
          isLoading={false}
          noDataMessage="HCM_NO_PENDING_RETURNS"
          pagination={true}
          manualPagination={true}
          paginationPerPage={10}
          paginationRowsPerPageOptions={[10, 20, 50, 100]}
          customCellRenderer={customCellRenderer}
          enableExcelDownload={false}
          excelFileName="pending_transactions"
          className=""
          headerClassName=""
        />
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
