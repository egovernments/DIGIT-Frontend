import React, { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useCampaignSubmitting } from "./CampaignSubmitContext";
import { useNavigate } from "react-router-dom";
import { ViewComposer } from "@egovernments/digit-ui-react-components";
import { Toast, Loader, HeaderComponent } from "@egovernments/digit-ui-components";
import TagComponent from "./TagComponent";
import { I18N_KEYS } from "../utils/i18nKeyConstants";
import { getCampaignDeliveryMethods, getDeliveryMethods } from "../utils/deliveryMethods";
import useCampaignStore from "../hooks/useCampaignStore";
import { activateOnKey } from "../utils";

function mergeObjects(item) {
  const arr = item;
  const mergedArr = [];
  const mergedAttributes = new Set();

  arr.forEach((obj) => {
    if (!mergedAttributes.has(obj.attribute)) {
      const sameAttrObjs = arr.filter((o) => o.attribute === obj.attribute);

      if (sameAttrObjs.length > 1) {
        const fromValue = Math.min(...sameAttrObjs.map((o) => o.value));
        const toValue = Math.max(...sameAttrObjs.map((o) => o.value));

        mergedArr.push({
          fromValue,
          toValue,
          value: fromValue > 0 && toValue > 0 ? `${fromValue} to ${toValue}` : null,
          operator: "IN_BETWEEN",
          attribute: obj.attribute,
        });

        mergedAttributes.add(obj.attribute);
      } else {
        mergedArr.push(obj);
      }
    }
  });

  return mergedArr;
}

function loopAndReturn(dataa, t) {
  let newArray = [];
  const data = dataa?.map((i) => ({ ...i, operator: i?.operator, attribute: i?.attribute }));

  data.forEach((item) => {
    // Check if an object with the same attribute already exists in the newArray
    const existingIndex = newArray.findIndex((element) => element.attribute === item.attribute);
    if (existingIndex !== -1) {
      // If an existing item is found, replace it with the new object
      const existingItem = newArray[existingIndex];
      newArray[existingIndex] = {
        attribute: existingItem.attribute,
        operator: "IN_BETWEEN",
        toValue: existingItem.value && item.value ? Math.min(existingItem.value, item.value) : null,
        fromValue: existingItem.value && item.value ? Math.max(existingItem.value, item.value) : null,
      };
    } else if (item?.operator === "EQUAL_TO") {
      newArray.push({
        ...item,
        value: item?.value ? t(item?.value) : null,
      });
    } else {
      newArray.push(item);
    }
  });

  const withKey = newArray.map((i, c) => ({ key: c + 1, ...i }));
  const format = withKey.map((i) => {
    if (i.operator === "IN_BETWEEN") {
      return {
        ...i,
        value: `${i?.toValue ? i?.toValue : "N/A"}  to ${i?.fromValue ? i?.fromValue : "N/A"}`,
      };
    }
    return {
      ...i,
    };
  });
  return format;
}

// Build a fingerprint string from deliveryRules for persistence verification
const getDeliveryFingerprint = (deliveryRules) => {
  if (!deliveryRules?.length) return "";
  try {
    return deliveryRules
      .flatMap((rule) =>
        (rule?.cycles || []).flatMap((cycle) =>
          (cycle?.deliveries || []).flatMap((delivery) =>
            (delivery?.doseCriteria || []).map((criteria) => {
              const variants = (criteria?.ProductVariants || [])
                .map((pv) => `${pv.productVariantId}:${pv.quantity}`)
                .sort()
                .join("|");
              return `${criteria.condition || ""}~${variants}`;
            })
          )
        )
      )
      .sort()
      .join(",");
  } catch (e) {
    return "";
  }
};

function reverseDeliveryRemap(data, t) {
  if (!data) return null;
  const reversedData = [];
  let currentCycleIndex = null;
  let currentCycle = null;

  const operatorMapping = {
    "<=": "LESS_THAN_EQUAL_TO",
    ">=": "GREATER_THAN_EQUAL_TO",
    "<": "LESS_THAN",
    ">": "GREATER_THAN",
    "==": "EQUAL_TO",
    "!=": "NOT_EQUAL_TO",
    IN_BETWEEN: "IN_BETWEEN",
  };

  const cycles = data?.[0]?.cycles || [];
  const mapProductVariants = (productVariants) => {
    return productVariants.map((variant, key) => ({
      key: key + 1,
      quantity: variant.quantity,
      value: variant.productVariantId,
      name: variant.name,
    }));
  };
  const parseConditionAndCreateRules = (condition, ruleKey, products) => {
    const conditionParts = condition.split("and").map((part) => part.trim());
    const attributes = [];
    const processedIndices = new Set();

    for (let i = 0; i < conditionParts.length; i++) {
      if (processedIndices.has(i)) continue;
      const part = conditionParts[i];

      // Check for single-expression IN_BETWEEN: "3<=age<=11" or "3 <= age <= 11"
      const operatorPattern = /(<=|<)/g;
      const operators = part.match(operatorPattern);
      if (operators && operators.length === 2) {
        const splitParts = part.split(/<=|</).map((p) => p.trim());
        if (splitParts.length === 3 && /^\d+(\.\d+)?$/.test(splitParts[0]) && /^\d+(\.\d+)?$/.test(splitParts[2]) && !/^\d+(\.\d+)?$/.test(splitParts[1])) {
          attributes.push({
            key: attributes.length + 1,
            operator: { code: operatorMapping["IN_BETWEEN"] },
            attribute: { code: splitParts[1] },
            fromValue: splitParts[0],
            toValue: splitParts[2],
          });
          continue;
        }
      }

      // Check consecutive pair IN_BETWEEN: "3<=age" + "age<=11"
      if (i + 1 < conditionParts.length) {
        const nextPart = conditionParts[i + 1];
        const lowerBoundMatch = part.match(/^(\d+(?:\.\d+)?)\s*(<=|<)\s*(.+)$/);
        const upperBoundMatch = nextPart.match(/^(.+?)\s*(<=|<)\s*(\d+(?:\.\d+)?)$/);

        if (lowerBoundMatch && upperBoundMatch && lowerBoundMatch[3].trim().toLowerCase() === upperBoundMatch[1].trim().toLowerCase()) {
          attributes.push({
            key: attributes.length + 1,
            operator: { code: operatorMapping["IN_BETWEEN"] },
            attribute: { code: lowerBoundMatch[3].trim() },
            fromValue: lowerBoundMatch[1],
            toValue: upperBoundMatch[3],
          });
          processedIndices.add(i + 1);
          continue;
        }
      }

      // Regular condition: "attribute <= value" or "attribute >= value" etc.
      const match = part.match(/^(.+?)\s*(<=|>=|<|>|==|!=)\s*(.+)$/);
      if (match) {
        const attributeCode = match[1].trim();
        const operatorSymbol = match[2].trim();
        const value = match[3].trim();
        attributes.push({
          key: attributes.length + 1,
          value,
          operator: { code: operatorMapping[operatorSymbol] },
          attribute: { code: attributeCode },
        });
      }
    }

    return [
      {
        ruleKey: ruleKey + 1,
        delivery: {},
        products,
        attributes,
      },
    ];
  };

  const mapDoseCriteriaToDeliveryRules = (doseCriteria) => {
    return doseCriteria?.flatMap((criteria, ruleKey) => {
      const products = mapProductVariants(criteria.ProductVariants);
      return parseConditionAndCreateRules(criteria.condition, ruleKey, products);
    });
  };

  const mapDeliveries = (deliveries) => {
    return deliveries?.map((delivery, deliveryIndex) => ({
      active: deliveryIndex === 0,
      deliveryIndex: String(deliveryIndex + 1),
      deliveryRules: mapDoseCriteriaToDeliveryRules(delivery.doseCriteria),
    }));
  };

  const transformedCycles = cycles.map((cycle) => ({
    active: true,
    cycleIndex: String(cycle.id),
    deliveries: mapDeliveries(cycle.deliveries),
  }));

  return transformedCycles;
}
const DeliveryDetailsSummary = (props) => {
  const { t } = useTranslation();
  const isParentSubmitting = useCampaignSubmitting();
  const navigate = useNavigate();
  const tenantId = Digit.ULBService.getCurrentTenantId();
  const [formStorageData] = useCampaignStore("HCM_CAMPAIGN_MANAGER_FORM_DATA", null);
  const searchParams = new URLSearchParams(location.search);
  const id = searchParams.get("id");
  const noAction = searchParams.get("action");
  const [showToast, setShowToast] = useState(null);
  const [summaryErrors, setSummaryErrors] = useState(null);
  const isPreview = searchParams.get("preview");
  const [currentStep, setCurrentStep] = useState(1);
  const currentKey = searchParams.get("key");
  const [key, setKey] = useState(() => {
    const keyParam = searchParams.get("key");
    return keyParam ? parseInt(keyParam) : 1;
  });
  const handleRedirect = (step, activeCycle) => {
    const urlParams = new URLSearchParams(window.location.search);
    const id = urlParams.get("id");
    urlParams.set("key", step);
    urlParams.set("preview", false);
    if (activeCycle) {
      urlParams.set("activeCycle", activeCycle);
    }
    const newUrl = `${window.location.pathname}?${urlParams.toString()}`;
    navigate(newUrl);
  };

  function updateUrlParams(params) {
    const url = new URL(window.location.href);
    Object.entries(params).forEach(([key, value]) => {
      url.searchParams.set(key, value);
    });
    window.history.replaceState({}, "", url);
  }

  useEffect(() => {
    updateUrlParams({ key: key });
    window.dispatchEvent(new Event("checking"));
  }, [key]);

  useEffect(() => {
    if (props?.props?.summaryErrors) {
      if (props?.props?.summaryErrors?.deliveryErrors) {
        const temp = props?.props?.summaryErrors?.deliveryErrors?.map((i) => {
          return {
            ...i,
            onClick: i?.dateError ? () => handleRedirect(7) : () => handleRedirect(8, i?.cycle),
          };
        });
        setSummaryErrors({ ...props?.props?.summaryErrors, deliveryErrors: temp });
      } else {
        setSummaryErrors(props?.props?.summaryErrors);
      }
    }
  }, [props?.props?.summaryErrors]);

  const { isLoading, data, error, refetch, isFetching } = Digit.Hooks.campaign.useSearchCampaign({
    tenantId: tenantId,
    filter: {
      ids: [id],
    },
    config: {
      select: (data) => {
        const target = data?.[0]?.deliveryRules;
        const cycleData = reverseDeliveryRemap(target, t);

        return {
          cards: [
            {
              sections: [
                {
                  type: "DATA",
                  cardHeader: { value: t(I18N_KEYS.COMPONENTS.CAMPAIGN_DELIVERY_DETAILS), inlineStyles: { marginTop: 0, fontSize: "1.5rem" ,marginBottom:"1rem"} },
                  // cardSecondaryAction: noAction !== "false" && (
                  //   <div className="campaign-preview-edit-container" role="button" tabIndex={0} onKeyDown={activateOnKey} onClick={() => handleRedirect(7)}>
                  //     <span>{t(`CAMPAIGN_EDIT`)}</span>
                  //     <EditIcon />
                  //   </div>
                  // ),
                  values: [
                    {
                      key: "CAMPAIGN_NO_OF_CYCLES",
                      value: data?.[0]?.additionalDetails?.cycleData?.cycleConfgureDate?.cycle
                        || target?.[0]?.cycles?.length
                        || t(I18N_KEYS.COMPONENTS.CAMPAIGN_SUMMARY_NA),
                    },
                    {
                      key: "CAMPAIGN_NO_OF_DELIVERIES",
                      value: data?.[0]?.additionalDetails?.cycleData?.cycleConfgureDate?.deliveries
                        || target?.[0]?.cycles?.[0]?.deliveries?.length
                        || t(I18N_KEYS.COMPONENTS.CAMPAIGN_SUMMARY_NA),
                    },
                  ],
                },
              ],
            },
            ...cycleData?.map((item, index) => {
              return {
                name: `CYCLE_${index + 1}`,
                errorName: "deliveryErrors",
                sections: [
                  {
                    name: `CYCLE_${index + 1}`,
                    type: "COMPONENT",
                    cardHeader: { value: `${t(I18N_KEYS.COMPONENTS.CYCLE)} ${item?.cycleIndex}`, inlineStyles: { marginTop: 0, fontSize: "1.5rem" } },
                    // cardSecondaryAction: noAction !== "false" && (
                    //   <div className="campaign-preview-edit-container" role="button" tabIndex={0} onKeyDown={activateOnKey} onClick={() => handleRedirect(8)}>
                    //     <span>{t(`CAMPAIGN_EDIT`)}</span>
                    //     <EditIcon />
                    //   </div>
                    // ),
                    component: "CycleDataPreview",
                    props: {
                      data: item,
                    },
                  },
                ],
              };
            }),
          ],
          error: data?.[0]?.additionalDetails?.error,
          data: data?.[0],
          status: data?.[0]?.status,
        };
      },
      enabled: id ? true : false,
      staleTime: 0,
      cacheTime: 0,
    },
  });

  const campaignName = formStorageData?.HCM_CAMPAIGN_NAME?.campaignName || data?.data?.campaignName;

  // Retry search if delivery rules (cycles) are not yet persisted by the backend
  const retryCountRef = useRef(0);
  const retryTimerRef = useRef(null);
  const [isPolling, setIsPolling] = useState(false);
  const MAX_PERSISTENCE_RETRIES = 3;
  const PERSISTENCE_RETRY_DELAY_MS = 5000;

  useEffect(() => {
    // Compare the update request fingerprint against what the search returned
    if (isLoading || isFetching) return;
    const expectedFingerprint = Digit.SessionStorage.get("campaignDeliveryFingerprint");
    if (!expectedFingerprint) return; // No pending update to verify
    const serverFingerprint = getDeliveryFingerprint(data?.data?.deliveryRules);
    const isPersisted = serverFingerprint === expectedFingerprint;
    if (!isPersisted) {
      if (retryCountRef.current < MAX_PERSISTENCE_RETRIES) {
        // Don't start another timer if one is already running
        if (retryTimerRef.current) return;
        setIsPolling(true);
        retryTimerRef.current = setTimeout(() => {
          retryTimerRef.current = null;
          retryCountRef.current += 1;
          refetch();
        }, PERSISTENCE_RETRY_DELAY_MS);
      } else {
        setIsPolling(false);
        Digit.SessionStorage.del("campaignDeliveryFingerprint");
      }
    } else {
      // Data persisted, stop polling and clear the fingerprint
      retryCountRef.current = 0;
      setIsPolling(false);
      Digit.SessionStorage.del("campaignDeliveryFingerprint");
    }
  }, [isLoading, isFetching, data]);

  // Cleanup polling timer on unmount only
  useEffect(() => {
    return () => {
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    };
  }, []);

  const closeToast = () => {
    setShowToast(null);
  };
  useEffect(() => {
    if (showToast) {
      setTimeout(closeToast, 5000);
    }
  }, [showToast]);
  useEffect(() => {
    if (data?.status === "failed" && data?.error) {
      setShowToast({ label: data?.error, key: "error" });
    }
    if (data?.status === "creating") {
      setShowToast({ label: "CAMPAIGN_STATUS_CREATING_MESSAGE", key: "info" });
    }
    if (data?.status === "created" && data?.userGenerationSuccess?.length > 0) {
      setShowToast({ label: "CAMPAIGN_USER_GENERATION_SUCCESS", key: "success" });
    }
  }, [data]);

  // Supplies the display name of each delivery strategy, used by the summary built below.
  const { data: projectTypeMdms } = Digit.Hooks.useCustomMDMS(
    tenantId,
    "HCM-PROJECT-TYPES",
    [{ name: "projectTypes" }],
    { enabled: !!data?.data?.projectType },
    { schemaCode: "HCM-PROJECT-TYPES.projectTypes" }
  );

  // A campaign that uses delivery strategies is summarised by strategy rather than by cycles and
  // deliveries: the cycle and delivery counts are replaced by the list of chosen strategies, and
  // each strategy gets a card of its own instead of sharing one behind a delivery toggle. Every
  // other campaign type keeps the summary unchanged.
  const updatedObject = useMemo(() => {
    const base = { ...data };
    const cycleCard = base?.cards?.[1];
    const cycle = cycleCard?.sections?.[0]?.props?.data;
    const deliveries = cycle?.deliveries || [];

    const chosen = getCampaignDeliveryMethods(data?.data);

    // Prefer the code stamped on the delivery. Campaigns saved before that field existed still
    // hold the chosen strategies at campaign level, in the order the deliveries were built, so
    // position is a safe fallback for display when the counts match.
    const codeAt = (delivery, index) => delivery?.deliveryMethod || (chosen.length === deliveries.length ? chosen[index] : undefined);

    const isStrategyCampaign = deliveries.some((d, i) => !!codeAt(d, i));
    if (!isStrategyCampaign) return base;

    const record = projectTypeMdms?.MdmsRes?.["HCM-PROJECT-TYPES"]?.projectTypes?.find((e) => e?.code === data?.data?.projectType);
    const methodMeta = getDeliveryMethods(record);
    const labelFor = (code) => (code ? t(methodMeta.find((m) => m?.code === code)?.i18nKey || code) : t(I18N_KEYS.COMPONENTS.CAMPAIGN_SUMMARY_NA));

    const summaryCard = {
      sections: [
        {
          type: "DATA",
          cardHeader: { value: t(I18N_KEYS.COMPONENTS.CAMPAIGN_DELIVERY_DETAILS), inlineStyles: { marginTop: 0, fontSize: "1.5rem", marginBottom: "1rem" } },
          values: [
            {
              key: "CAMPAIGN_CHOSEN_DELIVERY_STRATEGIES",
              value: chosen.length > 0 ? chosen.map(labelFor).join(", ") : t(I18N_KEYS.COMPONENTS.CAMPAIGN_SUMMARY_NA),
            },
          ],
        },
      ],
    };

    const strategyCards = deliveries.map((delivery, index) => ({
      name: `DELIVERY_${index + 1}`,
      errorName: "deliveryErrors",
      sections: [
        {
          name: `DELIVERY_${index + 1}`,
          type: "COMPONENT",
          cardHeader: { value: labelFor(codeAt(delivery, index)), inlineStyles: { marginTop: 0, fontSize: "1.5rem" } },
          component: "CycleDataPreview",
          // One delivery per card, so CycleDataPreview renders no delivery toggle. It displays
          // whichever delivery is marked active, so the single delivery here must be marked so.
          props: { data: { ...cycle, deliveries: [{ ...delivery, active: true }] } },
        },
      ],
    }));

    return { ...base, cards: [summaryCard, ...strategyCards] };
  }, [data, projectTypeMdms, t]);

  const onStepClick = (currentStep) => {
    if (currentStep === 0) {
      setKey(7);
    } else if (currentStep === 2) setKey(9);
    else setKey(8);
  };
  if (isLoading) {
    // The flow already shows its overlay loader while saving - do not stack a second loader
    if (isParentSubmitting) return null;
    return <Loader page={true} variant={"PageLoader"} />
  }

  return (
    <>
      {!isParentSubmitting && (isLoading || (!data && !error) || isFetching || isPolling) && <Loader page={true} variant={"PageLoader"} loaderText={t(I18N_KEYS.COMPONENTS.DATA_SYNC_WITH_SERVER)} />}
      <div className="container-full">
        {/* <div className="card-container">
          <Card className="card-header-timeline">
            <TextBlock subHeader={t(I18N_KEYS.COMPONENTS.HCM_DELIVERY_DETAILS)} subHeaderClassName={"stepper-subheader"} wrapperClassName={"stepper-wrapper"} />
          </Card>
          <Card className="stepper-card">
            <Stepper
              customSteps={["HCM_CYCLES", "HCM_DELIVERY_RULES", "HCM_SUMMARY"]}
              currentStep={3}
              onStepClick={onStepClick}
              direction={"vertical"}
            />
          </Card>
        </div> */}
        <div className="card-container-delivery">
          <TagComponent campaignName={campaignName} />
          <div style={{ display: "flex", justifyContent: "space-between", marginTop: "1.5rem" }}>
            <HeaderComponent headingLevel={2} className="summary-header select-boundary-screen-heading">{t(I18N_KEYS.COMPONENTS.HCM_DELIVERY_DETAILS_SUMMARY)}</HeaderComponent>
          </div>
          <div className="campaign-summary-container delivery-summary">
            <ViewComposer data={updatedObject} cardErrors={summaryErrors} />
            {showToast && (
              <Toast
                type={showToast?.key === "error" ? "error" : showToast?.key === "info" ? "info" : "success"}
                label={t(showToast?.label)}
                onClose={closeToast}
              />
            )}
          </div>
        </div>
      </div>
    </>
  );
};

export default DeliveryDetailsSummary;
