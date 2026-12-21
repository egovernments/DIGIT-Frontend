import React, { useState, useMemo, useRef, Fragment, useEffect, useCallback, useTransition } from "react";
import { useTranslation } from "react-i18next";
import { useCampaignSubmitting } from "./CampaignSubmitContext";
import { useLocation, useNavigate } from "react-router-dom";
import { Wrapper } from "./SelectingBoundaryComponent";
// Removed TextBlock and Switch imports - unified campaign toggle card is commented out (controlled by DEFAULT_IS_UNIFIED_CAMPAIGN)
// import {  TextBlock, Switch } from "@egovernments/digit-ui-components";
import { AlertCard, Card, HeaderComponent, Loader, PopUp, Button, CardText, Tag } from "@egovernments/digit-ui-components";
import { CONSOLE_MDMS_MODULENAME } from "../Module";
import { I18N_KEYS } from "../utils/i18nKeyConstants";
import useCampaignStore from "../hooks/useCampaignStore";

// Default value for unified campaign mode. Change this to `false` to revert to normal campaign mode.
const DEFAULT_IS_UNIFIED_CAMPAIGN = true;

const SelectingBoundariesDuplicate = ({ onSelect, formData, ...props }) => {
  // Stabilize props reference — use ref-based comparison instead of JSON.stringify (avoids 55k-item serialization on every render)
  const sessionDataRaw = props?.props?.sessionData?.HCM_CAMPAIGN_SELECTING_BOUNDARY_DATA?.boundaryType;
  const sessionDataRef = useRef(sessionDataRaw);
  const sessionData = useMemo(() => {
    // Only update when the reference actually changes
    if (sessionDataRaw !== sessionDataRef.current) {
      sessionDataRef.current = sessionDataRaw;
    }
    return sessionDataRef.current;
  }, [sessionDataRaw]);

  const { t } = useTranslation();
  const isParentSubmitting = useCampaignSubmitting();
  const location = useLocation();
  const navigate = useNavigate();
  const isDraftCampaign = location.state?.isDraftCampaign;
  const queryParams = Digit.Hooks.useQueryParams();
  const tenantId = Digit.ULBService.getStateId();
  const searchParams = new URLSearchParams(location.search);
  const campaignNumber = searchParams.get("campaignNumber");
  const draft = searchParams.get("draft");

  // Campaign store hooks — declared early so hierarchyType can use hierarchyStoreData
  const [hierarchyStoreData] = useCampaignStore("HCM_CAMPAIGN_SELECTED_HIERARCHY", null);
  const [uploadIdData] = useCampaignStore("HCM_CAMPAIGN_MANAGER_UPLOAD_ID", {});
  const [formStorageData, setFormStorageData] = useCampaignStore("HCM_CAMPAIGN_MANAGER_FORM_DATA", {});
  const [adminSetupData] = useCampaignStore("HCM_ADMIN_CONSOLE_SET_UP", {});
  const [unifiedUploadData] = useCampaignStore("HCM_ADMIN_CONSOLE_UNIFIED_UPLOAD_DATA", {});

  const hierarchyType = props?.props?.dataParams?.hierarchyType || hierarchyStoreData?.name;

  const { data: HierarchySchema } = Digit.Hooks.useCustomMDMS(
    tenantId,
    CONSOLE_MDMS_MODULENAME,
    [{ name: "HierarchySchema" }],
    { select: (MdmsRes) => MdmsRes },
    { schemaCode: `${CONSOLE_MDMS_MODULENAME}.HierarchySchema` }
  );
  const { data: mailConfig } = Digit.Hooks.useCustomMDMS(
    tenantId,
    CONSOLE_MDMS_MODULENAME,
    [{ name: "mailConfig" }],
    { select: (MdmsRes) => MdmsRes },
    { schemaCode: `${CONSOLE_MDMS_MODULENAME}.mailConfig` }
  );
  // Load boundary localizations — only when hierarchyType is known (prevents empty module= call)
  const stateCode = Digit.ULBService.getStateId();
  const language = Digit.StoreData.getCurrentLanguage();
  const boundaryModuleCode = useMemo(
    () => (hierarchyType ? [`boundary-${hierarchyType}`] : []),
    [hierarchyType]
  );
  const { isLoading: isLocalizationLoading } = Digit.Services.useStore({
    stateCode,
    moduleCode: boundaryModuleCode,
    language,
    modulePrefix: "hcm",
    enabled: boundaryModuleCode.length > 0,
  });
  const lowestHierarchy = useMemo(() => {
    // Only use lowestHierarchy from MDMS if a matching "console" type entry exists for the selected hierarchy
    const schemas = HierarchySchema?.[CONSOLE_MDMS_MODULENAME]?.HierarchySchema || [];
    const consoleSchema = schemas.find((item) => item.type === "console" && item.hierarchy === hierarchyType);
    if (consoleSchema?.lowestHierarchy) return consoleSchema.lowestHierarchy;
    // No matching "console" type entry — show all levels (use the natural leaf from boundary hierarchy definition)
    const boundaryHierarchy = props?.props?.dataParams?.hierarchy?.boundaryHierarchy || [];
    if (!boundaryHierarchy.length) return undefined;
    const typesUsedAsParent = new Set(boundaryHierarchy.map((b) => b.parentBoundaryType).filter(Boolean));
    const leaf = boundaryHierarchy.find((b) => !typesUsedAsParent.has(b.boundaryType));
    return leaf?.boundaryType;
  }, [HierarchySchema, hierarchyType, props?.props?.dataParams?.hierarchy]);
  // Initialize from session data to prevent losing data on re-render
  const [selectedData, setSelectedData] = useState(
    props?.props?.sessionData?.HCM_CAMPAIGN_SELECTING_BOUNDARY_DATA?.boundaryType?.selectedData || []
  );
  const [boundaryOptions, setBoundaryOptions] = useState(
    props?.props?.sessionData?.HCM_CAMPAIGN_SELECTING_BOUNDARY_DATA?.boundaryType?.boundaryData || {}
  );
  const [isDataLoaded, setIsDataLoaded] = useState(false);
  const [executionCount, setExecutionCount] = useState(0);
  const [currentStep, setCurrentStep] = useState(2);
  const [isLoading, setIsLoading] = useState(true);
  // useTransition keeps the loader visible while React renders the heavy component tree
  // (SelectingBoundaryComponent with 16k+ boundary items) in the background.
  const [isMountPending, startMountTransition] = useTransition();
  const [showPopUp, setShowPopUp] = useState(false);
  const currentKey = searchParams.get("key");
  const [key, setKey] = useState(() => {
    const keyParam = searchParams.get("key");
    return keyParam ? parseInt(keyParam) : 1;
  });
  const campaignName = props?.props?.sessionData?.HCM_CAMPAIGN_NAME?.campaignName;
  const [restrictSelection, setRestrictSelection] = useState(null);
  // setIsUnifiedCampaign is not used since toggle is removed; kept as comment for future re-enablement
  // const [isUnifiedCampaign, setIsUnifiedCampaign] = useState(
  //   props?.props?.sessionData?.HCM_CAMPAIGN_SELECTING_BOUNDARY_DATA?.boundaryType?.isUnifiedCampaign || false
  // );
  const [isUnifiedCampaign] = useState(DEFAULT_IS_UNIFIED_CAMPAIGN);

  // useEffect(() => {
  //   setKey(currentKey);
  //   setCurrentStep(currentKey);
  // }, [currentKey]);

  // Only fetch campaign data when session data is NOT available (first visit to boundary step).
  // When session data exists (user navigated back), boundaries are already in session — skip the API call.
  // A session entry with an empty selection (left behind when other setup steps ran in this SPA
  // session) must not block seeding from the saved draft — treat it as "no session data"
  const hasSessionData = !!sessionData?.selectedData?.length;
  const reqCriteria = useMemo(() => ({
    url: `/project-factory/v1/project-type/search`,
    body: {
      CampaignDetails: {
        tenantId: tenantId,
        campaignNumber: campaignNumber,
      },
    },
    config: {
      enabled: !!campaignNumber && !hasSessionData,
      select: (data) => {
        return data?.CampaignDetails?.[0];
      },
      // No staleTime: the draft changes on every boundary submit, so a cached copy
      // makes Edit Boundaries reopen with the pre-submit selection. Always refetch.
      gcTime: 0,
      staleTime: 0,
    },
  }), [tenantId, campaignNumber, hasSessionData]);

  const { data: campaignData, isFetching } = Digit.Hooks.useCustomAPIHook(reqCriteria);

  // Seed local state from session/draft exactly once. The parent rebuilds the session
  // object (new references) on every save, so re-applying it on each change loops
  // seed → save → session-change → seed forever; after the first seed the user's local
  // edits are the source of truth and nothing may overwrite them.
  const hasSeededRef = useRef(false);

  // Load data from session/API - runs until one source has been applied
  useEffect(() => {
    // Wait for API to finish fetching if campaignNumber exists
    if (campaignNumber && isFetching) return;

    // Only load from campaignData if sessionData has no boundary selection
    if (hasSeededRef.current) {
      // already seeded — local edits own the state now
    } else if (!hasSessionData && campaignData?.boundaries) {
      setSelectedData(campaignData?.boundaries || []);
      hasSeededRef.current = true;
      // Commented: isUnifiedCampaign is now always controlled by DEFAULT_IS_UNIFIED_CAMPAIGN, user toggle removed
      // if (campaignData?.additionalDetails?.isUnifiedCampaign !== undefined) {
      //   setIsUnifiedCampaign(campaignData?.additionalDetails?.isUnifiedCampaign);
      // }
    } else if (hasSessionData) {
      // Session data takes priority - use reference check to avoid expensive JSON.stringify on 55k items
      if (sessionData?.selectedData && sessionData.selectedData !== selectedData) {
        setSelectedData(sessionData.selectedData);
      }
      if (sessionData?.boundaryData && sessionData.boundaryData !== boundaryOptions) {
        setBoundaryOptions(sessionData.boundaryData);
      }
      hasSeededRef.current = true;
      // Commented: isUnifiedCampaign is now always controlled by DEFAULT_IS_UNIFIED_CAMPAIGN, user toggle removed
      // if (sessionData?.isUnifiedCampaign !== undefined && sessionData.isUnifiedCampaign !== isUnifiedCampaign) {
      //   setIsUnifiedCampaign(sessionData.isUnifiedCampaign);
      // }
    }

    // Mark data as loaded only after we've processed available data
    if (!isDataLoaded) {
      setIsDataLoaded(true);
    }
    // Use startTransition so React keeps the loader visible while it renders
    // the heavy SelectingBoundaryComponent tree (16k+ items) in the background.
    // Unlike rAF, this actually prevents the UI from freezing during computation.
    startMountTransition(() => {
      setIsLoading(false);
    });
    // sessionData/campaignData are deps because either can arrive after mount (session
    // hydrates async, and navigating back lets other steps rewrite the session entry);
    // with only [isFetching, campaignNumber] a late arrival was never applied and the
    // screen stayed empty. The reference checks above keep re-runs from looping.
  }, [isFetching, campaignNumber, hasSessionData, sessionData, campaignData]);

  // Only save to session after data is loaded to prevent overwriting with empty values
  useEffect(() => {
    if (!isDataLoaded) return;

    onSelect("boundaryType", {
      selectedData: selectedData,
      boundaryData: boundaryOptions,
      updateBoundary: !restrictSelection,
      isUnifiedCampaign,
    });
  }, [selectedData, boundaryOptions, restrictSelection, isUnifiedCampaign, isDataLoaded]);

  useEffect(() => {
    // Show popup on initial load if there's upload data and user hasn't made a choice yet
    if (restrictSelection !== null) return;

    const hasUploadData =
      props?.props?.sessionData?.HCM_CAMPAIGN_UPLOAD_BOUNDARY_DATA?.uploadBoundary?.uploadedFile?.length > 0 ||
      props?.props?.sessionData?.HCM_CAMPAIGN_UPLOAD_FACILITY_DATA?.uploadFacility?.uploadedFile?.length > 0 ||
      props?.props?.sessionData?.HCM_CAMPAIGN_UPLOAD_USER_DATA?.uploadUser?.uploadedFile?.length > 0 ||
      props?.props?.sessionData?.HCM_CAMPAIGN_UPLOAD_UNIFIED_DATA?.uploadUnified?.uploadedFile?.length > 0;

    if (!hasUploadData) return;

    // If boundaries are empty but upload data exists, data is stale (e.g., hierarchy type changed).
    // Auto-clear without showing the popup.
    const hasBoundaries = props?.props?.sessionData?.HCM_CAMPAIGN_SELECTING_BOUNDARY_DATA?.boundaryType?.selectedData?.length > 0;
    if (!hasBoundaries) {
      setRestrictSelection(false);
      return;
    }

    setRestrictSelection(true);
    setShowPopUp(true);
  }, [props?.props?.sessionData, restrictSelection]);

  const handleBoundaryChange = (value) => {
    setBoundaryOptions(value?.boundaryOptions);
    setSelectedData(value?.selectedData);
    setRestrictSelection(value?.restrictSelection);
  };

  // function updateUrlParams(params) {
  //   const url = new URL(window.location.href);
  //   Object.entries(params).forEach(([key, value]) => {
  //     url.searchParams.set(key, value);
  //   });
  //   window.history.replaceState({}, "", url);
  // }

  // useEffect(() => {
  //   updateUrlParams({ key: key });
  //   window.dispatchEvent(new Event("checking"));
  // }, [key]);

  const checkDataPresent = ({ action }) => {
    if (action === false) {
      setShowPopUp(false);
      setRestrictSelection(false);

      // Clear upload session data when updating boundaries
      setFormStorageData({
        ...formStorageData,
        HCM_CAMPAIGN_UPLOAD_FACILITY_DATA: {
          uploadFacility: {
            uploadedFile: [],
            isSuccess: false,
          },
        },
        HCM_CAMPAIGN_UPLOAD_USER_DATA: {
          uploadUser: {
            uploadedFile: [],
            isSuccess: false,
          },
        },
        HCM_CAMPAIGN_UPLOAD_UNIFIED_DATA: {
          uploadUnified: {
            uploadedFile: [],
            isSuccess: false,
          },
        },
      });

      return;
    }
    if (action === true) {
      setShowPopUp(false);
      setRestrictSelection(true);
      return;
    }
  };

  const Template = {
    url: "/project-factory/v1/project-type/cancel-campaign",
    body: {
      CampaignDetails: {
        tenantId: tenantId,
        campaignId: queryParams?.id,
      },
    },
  };
  const mutation = Digit.Hooks.useCustomAPIMutationHook(Template);

  const handleCancelClick = async () => {
    await mutation.mutate(
      {},
      {
        onSuccess: async (result) => {
          navigate(`/${window?.contextPath}/employee/campaign/my-campaign-new`);
        },
        onError: (error, result) => {
          const errorCode = error?.response?.data?.Errors?.[0]?.code;
          console.error(errorCode);
        },
      }
    );
  };

  const isBoundaryDataLoading = !!hierarchyType && props?.props?.hierarchyData === undefined;
  // Wait for boundary localizations to load so dropdown labels render correctly.
  // Only check when localization is actually needed (hierarchyType is known).
  const isLocalizationPending = boundaryModuleCode.length > 0 && isLocalizationLoading;

  if (isLoading || isMountPending || isBoundaryDataLoading || isLocalizationPending) {
    // The flow already shows its overlay loader while saving - do not stack a second loader
    if (isParentSubmitting) return null;
    return <Loader page={true} variant={"PageLoader"} />
  }

  return (
    <>
      <div className="container-full">
        <div className="card-container-delivery">
          <Card>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                <Tag label={campaignName} type="monochrome" stroke={true} />
                {hierarchyType && (
                  <Tag
                    label={`${t(I18N_KEYS.COMPONENTS.HCM_HIERARCHY_TYPE)} : ${t(hierarchyType)}`}
                    type="warning"
                    stroke={true}
                  />
                )}
              </div>
              {/* Commenting Cancel Campaign feature */}
              {/* {isDraftCampaign ? (
                <div className="digit-tag-container" style={{ margin: "0rem" }}>
                  <Chip text={`${t(I18N_KEYS.COMPONENTS.CANCEL_CAMPAIGN)}`} onClick={handleCancelClick} hideClose={false} />
                </div>
              ) : null} */}
            </div>
            <HeaderComponent headingLevel={2} className="select-boundary-screen-heading">{t(I18N_KEYS.COMPONENTS.CAMPAIGN_SELECT_BOUNDARY)}</HeaderComponent>
            <p className="dates-description">{t(I18N_KEYS.COMPONENTS.CAMPAIGN_SELECT_BOUNDARIES_DESCRIPTION)}</p>
            <Wrapper
              hierarchyType={hierarchyType}
              lowest={lowestHierarchy}
              selectedData={selectedData}
              boundaryOptions={boundaryOptions}
              hierarchyData={props?.props?.hierarchyData}
              isMultiSelect={"true"}
              restrictSelection={restrictSelection}
              onSelect={(value) => {
                handleBoundaryChange(value);
              }}
            ></Wrapper>
          </Card>
          {/*Commenting alert card for now*/}
          {/* <AlertCard
            populators={{
              name: "infocard",
            }}
            variant="default"
            style={{ margin: "0rem", maxWidth: "100%", marginTop: "1.5rem", marginBottom: "2rem" }}
            additionalElements={[
              <span style={{ color: "#505A5F" }}>
                {t(I18N_KEYS.COMPONENTS.HCM_BOUNDARY_INFO)}
                &nbsp;
                <a href={`mailto:${mailConfig?.[CONSOLE_MDMS_MODULENAME]?.mailConfig?.[0]?.mailId}`} style={{ color: "black" }}>
                  {mailConfig?.[CONSOLE_MDMS_MODULENAME]?.mailConfig?.[0]?.mailId}
                </a>
              </span>,
            ]}
            label={"Info"}
          /> */}
          {/* Commented: Unified campaign toggle card removed - isUnifiedCampaign is now always controlled by DEFAULT_IS_UNIFIED_CAMPAIGN constant.
              To re-enable the toggle, uncomment this card and restore the session/API overrides in the useEffects above. */}
          {/* <Card style={{ marginTop: "1.5rem", marginBottom: "1.5rem" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <TextBlock
                subHeader={t(I18N_KEYS.COMPONENTS.HCM_UNIFIED_UPLOAD_OPTION)}
                subHeaderClassName={"switch-unified-upload"}
                body={t(I18N_KEYS.COMPONENTS.HCM_UNIFIED_UPLOAD_OPTION_DESC)}
              ></TextBlock>
              <Switch
                isLabelFirst={true}
                label={t(I18N_KEYS.COMPONENTS.HCM_USE_UNIFIED_UPLOAD)}
                isCheckedInitially={isUnifiedCampaign}
                onToggle={(checked) => setIsUnifiedCampaign(checked)}
                disabled={restrictSelection}
              />
            </div>
          </Card> */}
        </div>
      </div>
      {showPopUp && (
        <PopUp
          className={"boundaries-pop-module"}
          type={"default"}
          heading={t(I18N_KEYS.COMPONENTS.ES_CAMPAIGN_UPDATE_BOUNDARY_MODAL_HEADER)}
          children={[
            <div>
              <CardText style={{ margin: 0 }}>{t(I18N_KEYS.COMPONENTS.ES_CAMPAIGN_UPDATE_BOUNDARY_MODAL_TEXT) + " "}</CardText>
            </div>,
          ]}
          onOverlayClick={() => {
            setShowPopUp(false);
          }}
          onClose={() => {
            setShowPopUp(false);
          }}
          footerChildren={[
            <Button
              type={"button"}
              size={"large"}
              variation={"secondary"}
              label={t(I18N_KEYS.COMPONENTS.ES_CAMPAIGN_BOUNDARY_MODAL_BACK)}
              title={t(I18N_KEYS.COMPONENTS.ES_CAMPAIGN_BOUNDARY_MODAL_BACK)}
              onClick={() => {
                checkDataPresent({ action: false });
              }}
            />,
            <Button
              type={"button"}
              size={"large"}
              variation={"primary"}
              label={t(I18N_KEYS.COMPONENTS.ES_CAMPAIGN_BOUNDARY_MODAL_SUBMIT)}
              title={t(I18N_KEYS.COMPONENTS.ES_CAMPAIGN_BOUNDARY_MODAL_SUBMIT)}
              onClick={() => {
                checkDataPresent({ action: true });
              }}
            />,
          ]}
          sortFooterChildren={true}
        ></PopUp>
      )}
    </>
  );
};

export default SelectingBoundariesDuplicate;
