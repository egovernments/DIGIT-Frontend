import React, { useEffect,useState, useMemo, useCallback } from "react";
import { useTranslation } from "react-i18next";
import {
  PopUp,
  Button,
  Toast,
  TextInput,
  TextArea,
  Dropdown,
  Loader,
  Card,
  ErrorMessage,
} from "@egovernments/digit-ui-components";
import { I18N_KEYS } from "../../utils/i18nKeyConstants";
import { useCommodityProject } from "./CommodityProjectContext";
import usePaginatedSearch from "../../hooks/usePaginatedSearch";

const COMMODITY_KEYS = I18N_KEYS.COMMODITY_MANAGEMENT;

/**
 * CommodityShipmentPopup — modal for creating a single stock shipment from a warehouse.
 *
 * Props:
 *  - tenantId: current tenant
 *  - campaignId: campaign identifier
 *  - campaignNumber: campaign number for fetching campaign data (like BulkStockUpload)
 *  - fromFacility: { id, name } of the source warehouse (auto-filled, read-only)
 *  - productVariants: [{ productVariantId, name }] available commodities
 *  - warehouseStock: { [productVariantId]: available } at source, from §3.3.
 *    Values may be negative: a negative is not a quantity, it means dispatches
 *    have outrun confirmed arrivals, and this dialog has to tell that apart
 *    from a genuine zero to say so rather than silently refusing.
 *  - warehouseInTransit: { [productVariantId]: totalInTransitIn } stock on the
 *    way in but not yet accepted. Shown beside a refusal so that being blocked
 *    at zero is explicable.
 *  - stockCheckFailed: the §3.3 call failed, so there is no figure to validate
 *    against. Shipping is blocked with a stated reason rather than every item
 *    being rejected as if the facility held nothing.
 *  - onClose: callback to close the popup
 *  - onSuccess: (createdIds) => void, called after a successful shipment
 */
const CommodityShipmentPopup = ({
  tenantId,
  campaignId,
  campaignNumber,
  projectId: projectIdProp,
  fromFacility,
  productVariants = [],
  selectedCommodity: defaultCommodityId,
  warehouseStock = {},
  warehouseInTransit = {},
  stockCheckFailed = false,
  isTopLevel = false,
  onClose,
  onSuccess,
}) => {
  const { t } = useTranslation();

  // Form state
  const [waybillNumber, setWaybillNumber] = useState("");
  const [toFacility, setToFacility] = useState(null);
  const [comment, setComment] = useState("");

  // Commodity add state
  const [selectedCommodity, setSelectedCommodity] = useState(null);
  const [quantity, setQuantity] = useState("");

  // Shipment items list
  const [shipmentItems, setShipmentItems] = useState([]);

  // UI state
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showToast, setShowToast] = useState(null);
  const [errors, setErrors] = useState({});

  const projectServicePath = window.globalConfigs?.getConfig("PROJECT_SERVICE_PATH") || `health-project`;


  // Stock mutation (bulk create like BulkStockUpload)
  const stockMutation = Digit.Hooks.useCustomAPIMutationHook({
    url: `/stock/v1/bulk/_create`,
    params: {},
    body: {},
    config: { enabled: false },
  });

  // Get user's projects from context (projectStaff → project search, already at correct level)
  const { projects: contextProjects } = useCommodityProject();

  // Use the selected project (passed via prop) instead of always picking the first project
  const userProject = useMemo(() => {
    if (!contextProjects?.length) return null;
    if (projectIdProp) {
      return contextProjects.find((p) => p.id === projectIdProp) || contextProjects[0];
    }
    return contextProjects[0];
  }, [contextProjects, projectIdProp]);
  const userProjectId = userProject?.id;

  const toProjectIds = useMemo(() => {
    if (!userProject?.descendants?.length) return [];
    return userProject.descendants
      .filter((d) => d.parent === userProjectId)
      .map((d) => d.id);
  }, [userProject, userProjectId]);

  // Fetch project-facility mappings for descendant projects
  const facilityMappingCriteria = useMemo(
    () => ({
      url: `/${projectServicePath}/facility/v1/_search`,
      params: { tenantId },
      body: { ProjectFacility: { projectId: toProjectIds } },
      dataKey: "ProjectFacilities",
      config: {
        enabled: !!toProjectIds?.length,
        select: (data) => {
          const facilityToProject = {};
          const allFacilityIds = [];
          const seen = new Set();
          (data?.ProjectFacilities || []).forEach((pf) => {
            if (!pf.facilityId || !pf.projectId) return;
            if (!facilityToProject[pf.facilityId]) {
              facilityToProject[pf.facilityId] = pf.projectId;
            }
            if (!seen.has(pf.facilityId)) {
              seen.add(pf.facilityId);
              allFacilityIds.push(pf.facilityId);
            }
          });
          return { facilityToProject, allFacilityIds };
        },
      },
    }),
    [tenantId, toProjectIds],
  );
  const { data: facilityMappingData, isLoading: facilityMappingLoading } = usePaginatedSearch(
    facilityMappingCriteria,
  );
  const facilityToProject = facilityMappingData?.facilityToProject || {};
  const toFacilityIds = facilityMappingData?.allFacilityIds || [];

  // Fetch facility details (names) for the To facilities
  const facilityDetailsCriteria = useMemo(
    () => ({
      url: `/facility/v1/_search`,
      params: { tenantId },
      body: { Facility: { id: toFacilityIds } },
      dataKey: "Facilities",
      config: {
        enabled: !!toFacilityIds.length && !!tenantId,
        select: (data) => {
          return (data?.Facilities || []).map((f) => ({
            id: f.id,
            name: f.name || f.id,
          }));
        },
      },
    }),
    [tenantId, toFacilityIds],
  );
  const { data: toFacilitiesList = [], isLoading: facilityDetailsLoading } = usePaginatedSearch(
    facilityDetailsCriteria,
  );

  // Filter To facilities: exclude From facility, apply search text
  const [toSearchText, setToSearchText] = useState("");
  const filteredToFacilities = useMemo(() => {
    let list = toFacilitiesList.filter((f) => f.id !== fromFacility?.id);
    if (!toSearchText) return list;
    const lower = toSearchText.toLowerCase();
    return list.filter(
      (f) =>
        f.name?.toLowerCase().includes(lower) ||
        f.id?.toLowerCase().includes(lower),
    );
  }, [toFacilitiesList, fromFacility, toSearchText]);

  // Commodities available for dropdown: exclude already added items
  const availableCommodities = useMemo(() => {
    const addedIds = new Set(
      shipmentItems.map((item) => item.productVariantId),
    );
    return productVariants.filter((pv) => !addedIds.has(pv.productVariantId));
  }, [productVariants, shipmentItems]);

  /**
   * Builds the "exceeds available stock" message for one product.
   *
   * Appends stock that is on the way in but not yet accepted (§3.3
   * totalInTransitIn). Without it, being refused at 0 available looks like
   * missing data rather than the consequence of an unconfirmed delivery.
   */
  const stockErrorFor = useCallback(
    (productVariantId, available) => {
      const inTransit = warehouseInTransit[productVariantId] || 0;
      const base = `${t(COMMODITY_KEYS.HCM_QUANTITY_EXCEEDS_STOCK)} (${available})`;
      if (inTransit > 0) {
        return `${base} ${t(COMMODITY_KEYS.HCM_AVAILABLE_WITH_IN_TRANSIT)} (${inTransit})`;
      }
      return base;
    },
    [warehouseInTransit, t]
  );

  // Validate and add commodity to shipment list
  const handleAddCommodity = useCallback(() => {
    const newErrors = {};
    if (!selectedCommodity) {
      newErrors.commodity = t(COMMODITY_KEYS.HCM_PLEASE_SELECT_COMMODITY);
    }
    const qty = parseInt(quantity, 10);
    if (!qty || qty <= 0) {
      newErrors.quantity = t(COMMODITY_KEYS.HCM_QUANTITY_MUST_BE_POSITIVE);
    } else if (qty > 10000000) {
      newErrors.quantity = t(COMMODITY_KEYS.HCM_QUANTITY_EXCEEDS_MAX) || "Quantity cannot exceed 10,000,000";
    }
    if (!isTopLevel && selectedCommodity && qty > 0 && qty <= 10000000) {
      if (stockCheckFailed) {
        // §2.4: no figure came back, so there is nothing to validate against.
        // Treating that as 0 would reject the item for a reason that has
        // nothing to do with what the user typed.
        newErrors.quantity = t(COMMODITY_KEYS.HCM_STOCK_CHECK_FAILED);
      } else {
        const available = warehouseStock[selectedCommodity.productVariantId] || 0;
        if (available < 0) {
          // A negative balance is not a quantity owed, it means the figure could
          // not be computed. Block, but do not show the number: printing
          // "exceeds available stock (-1411)" tells the user nothing they can act on.
          newErrors.quantity = t(COMMODITY_KEYS.HCM_STOCK_COULD_NOT_BE_VERIFIED);
        } else if (qty > available) {
          newErrors.quantity = stockErrorFor(selectedCommodity.productVariantId, available);
        }
      }
    }
    if (Object.keys(newErrors).length) {
      setErrors((prev) => ({ ...prev, ...newErrors }));
      return;
    }

    setShipmentItems((prev) => [
      ...prev,
      {
        productVariantId: selectedCommodity.productVariantId,
        name: selectedCommodity.name || selectedCommodity.productVariantId,
        quantity: qty,
      },
    ]);
    setSelectedCommodity(null);
    setQuantity("");
    setErrors((prev) => ({ ...prev, commodity: null, quantity: null, items: null, itemStock: null }));
  }, [selectedCommodity, quantity, warehouseStock, stockCheckFailed, stockErrorFor, isTopLevel, t]);

  // Remove commodity from shipment list
  const handleRemoveItem = useCallback((index) => {
    setShipmentItems((prev) => prev.filter((_, i) => i !== index));
    // These errors describe the list as it was before the removal. Clearing them
    // stops a message about an item the user has just deleted from surfacing
    // later, once the list is empty and the render guard below turns true.
    setErrors((prev) => ({ ...prev, items: null, itemStock: null }));
  }, []);
  useEffect(() => {
  if (defaultCommodityId && productVariants.length) {
    const found = productVariants.find(
      (p) => p.productVariantId === defaultCommodityId
    );
    if (found) {
      setSelectedCommodity(found);
    }
  }
}, [defaultCommodityId, productVariants]);

  // Validate and submit shipment
  const handleShip = useCallback(async () => {
    const newErrors = {};
    if (!toFacility) {
      newErrors.to = t(COMMODITY_KEYS.HCM_DESTINATION_REQUIRED);
    }
    if (waybillNumber && (waybillNumber.length < 2 || waybillNumber.length > 200)) {
      newErrors.waybillNumber = t(COMMODITY_KEYS.HCM_WAYBILL_NUMBER_SIZE);
    }

    // Auto-add current selection if user filled commodity + quantity but didn't click "Add"
    let effectiveItems = shipmentItems;
    if (selectedCommodity && quantity) {
      const qty = parseInt(quantity, 10);
      if (qty > 10000000) {
        newErrors.quantity = t(COMMODITY_KEYS.HCM_QUANTITY_EXCEEDS_MAX) || "Quantity cannot exceed 10,000,000";
      } else if (qty > 0 && !shipmentItems.some((item) => item.productVariantId === selectedCommodity.productVariantId)) {
        const available = warehouseStock[selectedCommodity.productVariantId] || 0;
        // `available > 0` was wrong here: 0 > 0 is false, so a facility with a
        // genuinely empty balance skipped validation and auto-added any quantity.
        // It only ever looked harmless because the re-validation loop below
        // caught the case afterwards.
        if (!isTopLevel && stockCheckFailed) {
          newErrors.quantity = t(COMMODITY_KEYS.HCM_STOCK_CHECK_FAILED);
        } else if (!isTopLevel && available < 0) {
          newErrors.quantity = t(COMMODITY_KEYS.HCM_STOCK_COULD_NOT_BE_VERIFIED);
        } else if (!isTopLevel && qty > available) {
          newErrors.quantity = stockErrorFor(selectedCommodity.productVariantId, available);
        } else {
          const autoItem = {
            productVariantId: selectedCommodity.productVariantId,
            name: selectedCommodity.name || selectedCommodity.productVariantId,
            quantity: qty,
          };
          effectiveItems = [...shipmentItems, autoItem];
          setShipmentItems(effectiveItems);
          setSelectedCommodity(null);
          setQuantity("");
        }
      } else if (!(qty > 0)) {
        newErrors.quantity = t(COMMODITY_KEYS.HCM_QUANTITY_MUST_BE_POSITIVE);
      }
    } else if (selectedCommodity && !quantity) {
      newErrors.quantity = t(COMMODITY_KEYS.HCM_QUANTITY_MUST_BE_POSITIVE);
    } else if (!selectedCommodity && parseInt(quantity, 10) > 0 && !shipmentItems.length) {
      // A leftover quantity in the entry row is only a problem when there is
      // nothing in the list to ship. The dropdown resets after Add but the
      // quantity field does not, so without this guard a user who added a
      // commodity and then typed a number is told to "select a commodity"
      // while the thing they want to ship is already listed below.
      newErrors.commodity = t(COMMODITY_KEYS.HCM_PLEASE_SELECT_COMMODITY);
    }

    if (!effectiveItems.length) {
      newErrors.items = t(COMMODITY_KEYS.HCM_ADD_AT_LEAST_ONE_COMMODITY);
    }

    // Re-validate all items against current stock (skip for top-level)
    if (!isTopLevel && stockCheckFailed) {
      // §2.4: no stock figure arrived, so every item would fail against an
      // assumed 0. Say that the check failed rather than blaming the entries.
      newErrors.itemStock = t(COMMODITY_KEYS.HCM_STOCK_CHECK_FAILED);
    } else if (!isTopLevel) {
      effectiveItems.forEach((item) => {
        const available = warehouseStock[item.productVariantId] || 0;
        // Deliberately a different key from `items`. That one renders only when
        // the list is empty, and this error can only ever be set while the list
        // is non-empty, so routing it through `items` made it unreachable on
        // screen: the button did nothing and said nothing.
        if (available < 0) {
          newErrors.itemStock = `${item.name}: ${t(COMMODITY_KEYS.HCM_STOCK_COULD_NOT_BE_VERIFIED)}`;
        } else if (item.quantity > available) {
          newErrors.itemStock = `${item.name}: ${stockErrorFor(item.productVariantId, available)}`;
        }
      });
    }

    if (Object.keys(newErrors).length) {
      setErrors(newErrors);
      return;
    }

    setIsSubmitting(true);
    setErrors({});

    try {
      const userInfo = Digit.UserService.getUser()?.info;
      const timestamp = Date.now();
      const resolvedRefId = userProjectId || campaignId;
      const administrativeArea = userProject?.address?.boundary || "";

      // Build stock payload matching APK structure for proper ES indexing
      const stockPayload = effectiveItems.map((item) => ({
        tenantId: tenantId,
        clientReferenceId: crypto.randomUUID(),
        facilityId: toFacility.id,
        productVariantId: item.productVariantId,
        quantity: item.quantity,
        referenceId: resolvedRefId,
        referenceIdType: "PROJECT",
        campaignNumber: campaignNumber,
        transactionType: "DISPATCHED",
        transactionReason: comment || "",
        senderType: "WAREHOUSE",
        senderId: fromFacility.id,
        receiverType: "WAREHOUSE",
        receiverId: toFacility.id,
        waybillNumber: waybillNumber || null,
        dateOfEntry: timestamp,
        nonRecoverableError: false,
        isDeleted: false,
        additionalFields: {
          schema: "Stock",
          version: 1,
          fields: [
            { key: "sku", value: item.name || "" },
            { key: "stockEntryType", value: "ISSUED" },
            { key: "primaryRole", value: "SENDER" },
            { key: "secondaryRole", value: "RECEIVER" },
            { key: "status", value: "IN_TRANSIT" },
            { key: "administrativeArea", value: administrativeArea },
            ...(campaignNumber ? [{ key: "campaignNumber", value: campaignNumber || "" }] : []),
            ...(comment ? [{ key: "comment", value: comment }] : []),
          ],
        },
        auditDetails: {
          createdBy: userInfo?.uuid,
          lastModifiedBy: userInfo?.uuid,
          createdTime: timestamp,
          lastModifiedTime: timestamp,
        },
        clientAuditDetails: {
          createdBy: userInfo?.uuid,
          lastModifiedBy: userInfo?.uuid,
          createdTime: timestamp,
          lastModifiedTime: timestamp,
        },
      }));

      let failedCount = 0;

      // Use bulk create endpoint (like BulkStockUpload)
      try {
        await stockMutation.mutateAsync({
          url: `/stock/v1/bulk/_create`,
          body: {
            RequestInfo: {
              apiId: "hcm",
              ver: ".01",
              ts: timestamp,
              action: "_create",
              did: "1",
              key: "1",
              authToken: Digit.UserService.getUser()?.access_token,
              tenantId: tenantId,
            },
            Stock: stockPayload,
          },
        });
      } catch (error) {
        console.error("Bulk stock create error:", error);
        failedCount = stockPayload.length;
      }

      if (failedCount > 0) {
        setShowToast({
          key: "error",
          label: t(COMMODITY_KEYS.HCM_SHIPMENT_FAILED),
        });
      } else {
        // Look up the server-assigned ids so the caller can poll the search
        // index for these exact records (§3.1 filters on Data.id.keyword; the
        // backend declined to make clientReferenceId filterable). Without them
        // the caller can only refetch on a timer and hope the index has caught
        // up, which is what left a shipment invisible until a manual refresh.
        let createdIds = [];
        try {
          const clientReferenceIds = stockPayload.map((s) => s.clientReferenceId);
          const found = await Digit.CustomService.getResponse({
            url: "/stock/v1/_search",
            params: { offset: 0, limit: clientReferenceIds.length, tenantId },
            body: { Stock: { clientReferenceId: clientReferenceIds } },
          });
          createdIds = (found?.Stock || []).map((s) => s.id).filter(Boolean);
        } catch (error) {
          // The write succeeded; only the id lookup did not. Report success and
          // let the caller fall back to a plain refetch.
          console.error("Could not resolve created stock ids:", error);
        }
        onSuccess?.(createdIds);
      }
    } catch (error) {
      console.error("Shipment error:", error);
      setShowToast({
        key: "error",
        label: t(COMMODITY_KEYS.HCM_SHIPMENT_FAILED),
      });
    } finally {
      setIsSubmitting(false);
    }
  }, [
    toFacility,
    shipmentItems,
    selectedCommodity,
    quantity,
    warehouseStock,
    tenantId,
    fromFacility,
    stockMutation,
    userProjectId,
    userProject,
    campaignId,
    waybillNumber,
    comment,
    t,
    onSuccess,
    stockCheckFailed,
    stockErrorFor,
    isTopLevel,
  ]);

  const isLoadingInitialData =
    facilityMappingLoading ||
    facilityDetailsLoading;

  return (
    <>
      <PopUp
        className="cm-shipment-popup"
        type="default"
        style={{ maxWidth: "600px" }}
        heading={t(COMMODITY_KEYS.HCM_SHIP_COMMODITY)}
        children={[]}
        customIcon={"DeliveryTruckSpeed"}
        onOverlayClick={onClose}
        onClose={onClose}
        equalWidthButtons={true}
        footerChildren={isLoadingInitialData ? [] : [
          <Button
            key="close"
            type="button"
            size="large"
            variation="secondary"
            label={t(I18N_KEYS.COMPONENTS.HCM_CANCEL)}
            onClick={onClose}
            isDisabled={isSubmitting}
          />,
          <Button
            key="ship"
            type="button"
            size="large"
            variation="primary"
            label={
              isSubmitting
                ? t(COMMODITY_KEYS.HCM_SHIPPING)
                : t(COMMODITY_KEYS.HCM_SHIP_COMMODITY)
            }
            onClick={handleShip}
            isDisabled={isSubmitting}
          />,
        ]}
      >
        {isLoadingInitialData ? (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "center", padding: "3rem" }}>
            <Loader />
          </div>
        ) : (
        <>
        <div className="cm-shipment-field">
          <label className="cm-shipment-label">
            {t(COMMODITY_KEYS.HCM_WAYBILL_NUMBER)}
          </label>
          <TextInput
            label={t(COMMODITY_KEYS.HCM_WAYBILL_NUMBER)}
            value={waybillNumber}
            onChange={(e) => {
              const val = e.target.value;
              setWaybillNumber(val);
              if (val && (val.length < 2 || val.length > 200)) {
                setErrors((prev) => ({ ...prev, waybillNumber: t(COMMODITY_KEYS.HCM_WAYBILL_NUMBER_SIZE) }));
              } else {
                setErrors((prev) => ({ ...prev, waybillNumber: null }));
              }
            }}
            placeholder={t(COMMODITY_KEYS.HCM_WAYBILL_NUMBER)}
          />
          {errors.waybillNumber && <ErrorMessage message={errors.waybillNumber} />}
        </div>
        {/* Row 2: From + To */}
        <Card type={"secondary"}>
          <div className="cm-shipment-row">

          <div className="cm-shipment-field">
            <label className="cm-shipment-label">
              {t(COMMODITY_KEYS.HCM_FROM)}
            </label>
            <TextInput
              label={t(COMMODITY_KEYS.HCM_FROM)}
              value={fromFacility?.name || fromFacility?.id || ""}
              disabled={true}
            />
          </div>
          <div className="cm-shipment-field">
            <label className="cm-shipment-label">
              {t(COMMODITY_KEYS.HCM_TO)}{" "}
              <span style={{ color: "#B91900" }}>*</span>
            </label>
            <Dropdown
              option={filteredToFacilities}
              optionKey="name"
              selected={toFacility}
              select={(val) => {
                setToFacility(val);
                if (errors.to) setErrors((prev) => ({ ...prev, to: null }));
              }}
              placeholder={t(COMMODITY_KEYS.HCM_SEARCH_STAFF_WAREHOUSE)}
              showSearchBar={true}
              onSearchTextChange={setToSearchText}
            />
            {errors.to && <ErrorMessage message={errors.to} showIcon={true} />}
          </div>
          </div>
        </Card>

        <Card type={"secondary"}>
          <div className="cm-shipment-commodity-row-heading">{t(I18N_KEYS.COMMODITY_MANAGEMENT.COMMODITY_SPECIFICATIONS)}</div>
          <div className="cm-shipment-commodity-row">
            <div className="cm-shipment-field cm-shipment-commodity-field">
              <label className="cm-shipment-label">
                {t(COMMODITY_KEYS.HCM_COMMODITY)}
              </label>
              <Dropdown
                option={availableCommodities}
                optionKey="name"
                selected={selectedCommodity}
                select={(val) => {
                  setSelectedCommodity(val);
                  if (errors.commodity)
                    setErrors((prev) => ({ ...prev, commodity: null }));
                }}
                placeholder={t(COMMODITY_KEYS.HCM_SELECT_COMMODITY)}
              />
              {errors.commodity && (
                <ErrorMessage message={errors.commodity} showIcon={true} />
              )}
            </div>
            <div className="cm-shipment-field cm-shipment-quantity-field">
              <label className="cm-shipment-label">
                {t(COMMODITY_KEYS.HCM_QUANTITY)}
              </label>
              <TextInput
                label={t(COMMODITY_KEYS.HCM_QUANTITY)}
                type="number"
                value={quantity}
                onChange={(e) => {
                  setQuantity(e.target.value);
                  if (errors.quantity)
                    setErrors((prev) => ({ ...prev, quantity: null }));
                }}
                placeholder="0"
                min="1"
                max="10000000"
              />
              {errors.quantity && (
                <ErrorMessage message={errors.quantity} showIcon={true} />
              )}
            </div>
            <div className="cm-shipment-add-btn-wrapper">
              <Button
                type="button"
                variation="secondary"
                label={t(COMMODITY_KEYS.HCM_ADD)}
                onClick={handleAddCommodity}
                style={{ marginTop: "20px" }}
                icon={"AddBox"}
              />
            </div>
          </div>
          {/* Added Items List */}
          {shipmentItems.length > 0 && (
            <div className="cm-shipment-items-list">
              <table className="cm-shipment-items-table">
                <thead>
                  <tr>
                    <th>{t(COMMODITY_KEYS.HCM_COMMODITY)}</th>
                    <th>{t(COMMODITY_KEYS.HCM_QUANTITY)}</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {shipmentItems.map((item, index) => (
                    <tr key={item.productVariantId}>
                      <td>{item.name}</td>
                      <td>{item.quantity}</td>
                      <td>
                        <Button
                          onClick={() => handleRemoveItem(index)}
                          title={t(COMMODITY_KEYS.HCM_REMOVE)}
                          icon={"Delete"}
                          label={t(COMMODITY_KEYS.HCM_REMOVE)}
                          variation={"teritiary"}
                          size={"small"}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {errors.items && !shipmentItems.length && !selectedCommodity && (
            <ErrorMessage message={errors.items} showIcon={true} />
          )}
          {/* Rendered unconditionally. Stock errors are raised while the list is
              non-empty, so they cannot share the guard above. */}
          {errors.itemStock && (
            <ErrorMessage message={errors.itemStock} showIcon={true} />
          )}
        </Card>

        {/* Comment */}
        <div className="cm-shipment-field cm-shipment-comment">
          <label className="cm-shipment-label">
            {t(COMMODITY_KEYS.HCM_COMMENT)}
          </label>
          <TextArea
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder={t(COMMODITY_KEYS.HCM_COMMENT)}
            style={{ maxWidth: "100%" }}
          />
        </div>
        </>
        )}
      </PopUp>

      {showToast && (
        <div className="cm-shipment-toast-wrapper">
          <Toast
            label={showToast.label}
            type={showToast.key === "error" ? "error" : "success"}
            isDleteBtn={true}
            onClose={() => setShowToast(null)}
            transitionTime={5000}
          />
        </div>
      )}
    </>
  );
};

export default CommodityShipmentPopup;
