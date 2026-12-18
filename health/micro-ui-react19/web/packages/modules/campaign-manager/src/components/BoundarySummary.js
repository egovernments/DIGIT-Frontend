import React, { useEffect, useState, useRef, Fragment } from "react";
import { useTranslation } from "react-i18next";
import { ViewComposer } from "@egovernments/digit-ui-react-components";
import { Toast, Stepper, TextBlock, Card, Loader, HeaderComponent } from "@egovernments/digit-ui-components";
import TagComponent from "./TagComponent";
import { I18N_KEYS } from "../utils/i18nKeyConstants";
import useCampaignStore from "../hooks/useCampaignStore";
import { useCampaignSubmitting } from "./CampaignSubmitContext";

function boundaryDataGrp(boundaryData) {
  // Create an empty object to hold grouped data by type
  const groupedData = {};

  // Iterate through each boundary item in the data
  boundaryData?.forEach((item) => {
    const { type } = item; // Extract the type

    // If the type doesn't exist in the groupedData, create an array for it
    if (!groupedData[type]) {
      groupedData[type] = [];
    }

    // Add the current item to its corresponding type array
    groupedData[type].push(item);
  });

  // Convert the grouped object into an array of objects
  const result = Object.keys(groupedData).map((type) => ({
    type, // The type of the boundary
    boundaries: groupedData[type], // All items that belong to this type
  }));

  return result;
}

const MAX_PERSISTENCE_RETRIES = 3;
const PERSISTENCE_RETRY_DELAY_MS = 5000;

const BoundarySummary = (props) => {
  const { t } = useTranslation();
  const isParentSubmitting = useCampaignSubmitting();
  const tenantId = Digit.ULBService.getCurrentTenantId();
  const [formStorageData] = useCampaignStore("HCM_CAMPAIGN_MANAGER_FORM_DATA", null);
  const searchParams = new URLSearchParams(location.search);
  const id = searchParams.get("id");
  const [showToast, setShowToast] = useState(null);
  const [isPolling, setIsPolling] = useState(false);
  const retryCountRef = useRef(0);
  const retryTimerRef = useRef(null);
  const currentKey = searchParams.get("key");
  const campaignName = formStorageData?.HCM_CAMPAIGN_NAME?.campaignName || t(I18N_KEYS.COMMON.NA);
  const [key, setKey] = useState(() => {
    const keyParam = searchParams.get("key");
    return keyParam ? parseInt(keyParam) : 1;
  });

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

  const { isLoading, data, error, refetch, isFetching } = Digit.Hooks.campaign.useSearchCampaign({
    tenantId: tenantId,
    filter: {
      ids: [id],
    },
    config: {
      select: (data) => {
        const boundaryData = boundaryDataGrp(data?.[0]?.boundaries);
        const hierarchyType = data?.[0]?.hierarchyType;
        return {
          cards: [
            ...boundaryData?.map((item, index) => {
              return {
                name: `HIERARCHY_${index + 1}`,
                sections: [
                  {
                    name: `HIERARCHY_${index + 1}`,
                    type: "COMPONENT",
                    cardHeader: { value: `${t((hierarchyType + "_" + item?.type).toUpperCase())}`, inlineStyles: { color: "#0B4B66" } },
                    // cardHeader: { value: t("item?.boundaries?.type") },
                    component: "BoundaryDetailsSummary",
                    props: {
                      boundaries: item,
                      hierarchyType: hierarchyType,
                    },
                  },
                ],
              };
            }),
          ],
          apiResponse: {},
          additionalDetails: {},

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

  // Persistence polling: compare boundary fingerprint from update request against search result
  useEffect(() => {
    if (isLoading || isFetching) return;
    const expectedFingerprint = Digit.SessionStorage.get("campaignBoundaryFingerprint");
    if (!expectedFingerprint) return;

    const serverFingerprint = (data?.data?.boundaries || []).map((b) => b.code).sort().join(",");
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
        Digit.SessionStorage.del("campaignBoundaryFingerprint");
      }
    } else {
      retryCountRef.current = 0;
      setIsPolling(false);
      Digit.SessionStorage.del("campaignBoundaryFingerprint");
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
    setKey(currentKey);
  }, [currentKey]);

  const onStepClick = (currentStep) => {
    if (!props?.props?.sessionData?.HCM_CAMPAIGN_SELECTING_BOUNDARY_DATA) return;
    if (currentStep === 0) {
      setKey(5);
    } else setKey(6);
  };

  const updatedObject = { ...data };

  // Show a single loader while this screen has no data to render yet. When the campaign flow is
  // already showing its overlay loader (saving the step), stay silent instead of stacking a second
  // loader on top of it - that overlay covers the screen, so nothing goes blank.
  if (isLoading || (!data && !error) || isFetching || isPolling) {
    if (isParentSubmitting) return null;
    return <Loader page={true} variant={"PageLoader"} loaderText={isLoading ? undefined : t(I18N_KEYS.COMPONENTS.DATA_SYNC_WITH_SERVER)} />;
  }

  return (
    <>
      <div className="container-full">
        <div className="card-container-delivery">
          <TagComponent campaignName={campaignName} />
          <div style={{ display: "flex", justifyContent: "space-between", marginTop: "1.5rem" }}>
            <HeaderComponent headingLevel={2} className="summary-header select-boundary-screen-heading">{t(I18N_KEYS.COMPONENTS.ES_BOUNDARY_SUMMARY_HEADING)}</HeaderComponent>
          </div>
          <div className="campaign-summary-container boundary-summary">
            <ViewComposer data={updatedObject} />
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

export default BoundarySummary;
