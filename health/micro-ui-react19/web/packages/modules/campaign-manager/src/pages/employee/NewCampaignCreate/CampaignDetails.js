import { AlertCard, Button, HeaderComponent, Footer, Loader, Tag, Toast, PopUp } from "@egovernments/digit-ui-components";
import { useTranslation } from "react-i18next";
import React, { Fragment, useState, useEffect, useMemo, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useLocation } from "react-router-dom";
import { ViewComposer } from "@egovernments/digit-ui-react-components";
import { CustomSVG } from "@egovernments/digit-ui-components";
import { OutpatientMed, AdUnits, GlobeLocationPin, Groups, ListAltCheck, UploadCloud, Edit, Translate, DocumentIconSolid, ArrowForward } from "@egovernments/digit-ui-svg-components";
import { transformUpdateCreateData } from "../../../utils/transformUpdateCreateData";
import { CONSOLE_MDMS_MODULENAME } from "../../../Module";
import getMDMSUrl from "../../../utils/getMDMSUrl";
import { downloadExcelWithCustomName } from "../../../utils";
import { convertEpochToNewDateFormat } from "../../../utils/convertEpochToNewDateFormat";
import QRButton from "../../../components/CreateCampaignComponents/QRButton";
import { I18N_KEYS } from "../../../utils/i18nKeyConstants";
import { srOnlyStyle, activateOnKey } from "../../../utils";
import useCampaignStore from "../../../hooks/useCampaignStore";
import { getCampaignDeliveryMethods, getRoundType, usesDeliveryMethods } from "../../../utils/deliveryMethods";
import { resetCreateCampaignData, campaignStore } from "../../../store/campaignStore";

function transformCampaignData(inputObj = {}) {
  const deliveryRule = inputObj.deliveryRules?.[0] || {};
  const deliveryResources = deliveryRule.resources || [];

  const cycleDataArray = inputObj.additionalDetails?.cycleData?.cycleData || [];
  const cycle = cycleDataArray?.[0] || {};
  const configure = inputObj.additionalDetails?.cycleData?.cycleConfgureDate || {};

  // Extract resource by type
  const resourceByType = (type) => inputObj.resources?.filter((r) => r.type === type) || [];

  const boundaryFiles = resourceByType("boundary");
  const facilityFiles = resourceByType("facility");
  const userFiles = resourceByType("user");
  const unifiedFiles = [...resourceByType("unified-console"), ...resourceByType("unified-console-resources")];

  const deliveryRulesData = Array.isArray(inputObj.deliveryRules)
    ? inputObj.deliveryRules.map((rule) => ({
        id: rule.id || "",
        code: rule.code || "",
        name: rule.name || "",
        group: rule.group || "",
        deliveryAddDisable: rule.deliveryAddDisable,
        IsCycleDisable: rule.IsCycleDisable,
        beneficiaryType: rule.beneficiaryType,
        productCountHide: rule.productCountHide,
        eligibilityCriteria: rule.eligibilityCriteria || [],
        taskProcedure: rule.taskProcedure || [],
        dashboardUrls: rule.dashboardUrls || {},
        cycles:
          rule.cycles?.map((cycle) => ({
            id: cycle.id,
            startDate: Digit.DateUtils.ConvertEpochToDate(cycle.startDate)?.split("/")?.reverse()?.join("-") || "",
            endDate: Digit.DateUtils.ConvertEpochToDate(cycle.endDate)?.split("/")?.reverse()?.join("-") || "",
            mandatoryWaitSinceLastCycleInDays: cycle.mandatoryWaitSinceLastCycleInDays,
            deliveries:
              cycle.deliveries?.map((delivery) => ({
                id: delivery.id,
                deliveryStrategy: delivery.deliveryStrategy,
                mandatoryWaitSinceLastDeliveryInDays: delivery.mandatoryWaitSinceLastDeliveryInDays,
                doseCriteria:
                  delivery.doseCriteria?.map((criteria) => ({
                    condition: criteria.condition,
                    ProductVariants: criteria.ProductVariants || [],
                  })) || [],
              })) || [],
          })) || [],
        resources:
          rule.resources?.map((r) => ({
            name: r?.name || "",
            productVariantId: r?.productVariantId || null,
            isBaseUnitVariant: r?.isBaseUnitVariant || false,
            quantity: r?.quantity,
          })) || [],
      }))
    : [];

  return {
    HCM_CAMPAIGN_TYPE: {
      projectType: {
        ...deliveryRule,
        resources: Array.isArray(deliveryResources)
          ? deliveryResources.map((r) => ({
              name: r?.name || "",
              productVariantId: r?.productVariantId || null,
              isBaseUnitVariant: r?.isBaseUnitVariant || false,
            }))
          : [],
      },
    },
    HCM_CAMPAIGN_NAME: {
      campaignName: inputObj?.campaignName || "",
    },
    HCM_CAMPAIGN_DATE: {
      campaignDates: {
        startDate: Digit.DateUtils.ConvertEpochToDate(inputObj?.startDate)?.split("/")?.reverse()?.join("-"),
        endDate: Digit.DateUtils.ConvertEpochToDate(inputObj?.endDate)?.split("/")?.reverse()?.join("-"),
      },
    },
    HCM_CAMPAIGN_CYCLE_CONFIGURE: {
      cycleConfigure: {
        cycleConfgureDate: configure,
        cycleData: cycleDataArray,
        // Chosen delivery strategies, for campaign types that use them. This rebuilds the wizard
        // session from a saved campaign, so omitting it would lose the selection whenever the
        // delivery step is reopened from here.
        deliveryMethods: inputObj.additionalDetails?.cycleData?.deliveryMethods,
      },
    },
    HCM_CAMPAIGN_DELIVERY_DATA: {
      deliveryRule: deliveryRulesData,
    },
    HCM_CAMPAIGN_SELECTING_BOUNDARY_DATA: {
      boundaryType: {
        selectedData: inputObj?.boundaries || [],
      },
    },
    HCM_CAMPAIGN_UPLOAD_BOUNDARY_DATA: {
      uploadBoundary: {
        uploadedFile: boundaryFiles,
        isSuccess: boundaryFiles.length > 0,
      },
    },
    HCM_CAMPAIGN_UPLOAD_FACILITY_DATA: {
      uploadFacility: {
        uploadedFile: facilityFiles,
        isSuccess: facilityFiles.length > 0,
      },
    },
    HCM_CAMPAIGN_UPLOAD_USER_DATA: {
      uploadUser: {
        uploadedFile: userFiles,
        isSuccess: userFiles.length > 0,
      },
    },
    HCM_CAMPAIGN_UPLOAD_UNIFIED_DATA: {
      uploadUnified: {
        uploadedFile: unifiedFiles,
        isSuccess: unifiedFiles.length > 0,
      },
    },
  };
}

function formatIsoDate(dateStr) {
  if (!dateStr || typeof dateStr !== "string") return "";
  return dateStr.split("T")[0]; // returns "YYYY-MM-DD"
}

const CampaignDetails = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const isDraftCampaign = location.state?.isDraft;
  // Set by the copy dialog on the campaign it just created. Held in state so the popup is
  // dismissed for good rather than returning on the next render.
  const [showClonedPopup, setShowClonedPopup] = useState(Boolean(location.state?.campaignCloned));
  const searchParams = new URLSearchParams(location.search);
  const campaignNumber = searchParams.get("campaignNumber");
  const [showToast, setShowToast] = useState(null);
  const isDraft = searchParams.get("draft");
  const [showQRPopUp, setShowQRPopUp] = useState(false);
  // Holds the pending navigation target while the edit confirmation is on screen.
  const [pendingStrategyEdit, setPendingStrategyEdit] = useState(null);
  const tenantId = searchParams.get("tenantId") || Digit.ULBService.getCurrentTenantId();
  const url = getMDMSUrl(true);

  const [, setAdminConsole] = useCampaignStore("HCM_ADMIN_CONSOLE_DATA", {});
  const [, setAdminUpload] = useCampaignStore("HCM_ADMIN_CONSOLE_UPLOAD_DATA", {});
  const [, setUploadId] = useCampaignStore("HCM_CAMPAIGN_MANAGER_UPLOAD_ID", {});
  const [, setHierarchy] = useCampaignStore("HCM_CAMPAIGN_SELECTED_HIERARCHY", null);
  const [, setCampaignNumberInfo] = useCampaignStore("HCM_CAMPAIGN_NUMBER", null);

  // Clear stale store data when navigating to view-details for a different campaign
  useEffect(() => {
    campaignStore.dispatch(resetCreateCampaignData());
  }, []);

  // useEffect(() => {
  //   window.Digit.SessionStorage.del("HCM_CAMPAIGN_MANAGER_FORM_DATA");
  //   window.Digit.SessionStorage.del("HCM_CAMPAIGN_MANAGER_UPLOAD_ID");
  //   window.Digit.SessionStorage.del("HCM_CAMPAIGN_UPDATE_FORM_DATA");
  // }, []);

  const reqCriteria = {
    url: `/project-factory/v1/project-type/search`,
    body: {
      CampaignDetails: {
        tenantId: tenantId,
        campaignNumber: campaignNumber,
        isOverrideDatesFromProject: true,
      },
    },
    config: {
      enabled: !!campaignNumber,
      staleTime: 0,
      cacheTime: 0,
      refetchOnMount: "always",
      select: (data) => {
        return data?.CampaignDetails?.[0];
      },
    },
  };

  const { isLoading, data: campaignData, isFetching, refetch } = Digit.Hooks.useCustomAPIHook(reqCriteria);

  // Retry search if resources are not yet persisted after upload
  const retryCountRef = useRef(0);
  const retryTimerRef = useRef(null);
  const afterUpload = location.state?.afterUpload;
  const [isPolling, setIsPolling] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!afterUpload) return;
    if (isLoading || isFetching) return;
    const resources = campaignData?.resources;
    if (!resources || resources.length === 0) {
      if (retryCountRef.current < 3) {
        setIsPolling(true);
        retryTimerRef.current = setTimeout(() => {
          retryCountRef.current += 1;
          refetch();
        }, 5000);
      } else {
        setIsPolling(false);
      }
    } else {
      retryCountRef.current = 0;
      setIsPolling(false);
    }
    return () => {
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
      }
    };
  }, [afterUpload, isLoading, isFetching, campaignData]);

  const BOUNDARY_HIERARCHY_TYPE = campaignData?.hierarchyType;

  const hierarchyDefinitionReqCriteria = useMemo(() => {
    return {
      url: `/boundary-service/boundary-hierarchy-definition/_search`,
      changeQueryName: `${BOUNDARY_HIERARCHY_TYPE}`,
      body: {
        BoundaryTypeHierarchySearchCriteria: {
          tenantId: tenantId,
          limit: 2,
          offset: 0,
          hierarchyType: BOUNDARY_HIERARCHY_TYPE,
        },
      },
      config: {
        enabled: !!BOUNDARY_HIERARCHY_TYPE,
      },
    };
  }, [tenantId, BOUNDARY_HIERARCHY_TYPE]);

  const { data: hierarchyDefinition } = Digit.Hooks.useCustomAPIHook(hierarchyDefinitionReqCriteria);

  // The campaign type declares the delivery strategies it offers, if any. Used below to decide
  // whether this campaign is gated on the delivery step being completed.
  const { data: projectTypeMdms } = Digit.Hooks.useCustomMDMS(
    tenantId,
    "HCM-PROJECT-TYPES",
    [{ name: "projectTypes" }],
    { enabled: !!campaignData?.projectType },
    { schemaCode: "HCM-PROJECT-TYPES.projectTypes" }
  );

  // A copy that uses delivery strategies arrives with the delivery rules of the campaign it was
  // copied from, so its cycle dates and quantities still belong to that campaign. These two steps
  // say what has to be put right before the copy can be created. Shown only while it is still a
  // draft - once the campaign is created there is nothing left to complete.
  //
  // Keyed on the strategies the campaign carries, the same question CloneCampaignWrapper asks
  // before copying the rules, so the checklist cannot appear for a copy that was never given any.
  const isStrategyCopyDraft = useMemo(
    () =>
      getCampaignDeliveryMethods(campaignData).length > 0 &&
      Boolean(campaignData?.additionalDetails?.cloneFrom) &&
      campaignData?.status !== "created",
    [campaignData]
  );

  const clonedCampaignSteps = useMemo(() => {
    if (!isStrategyCopyDraft) return null;
    return [
      {
        title: I18N_KEYS.CAMPAIGN_CREATE.HCM_CLONE_STEP_EDIT_DELIVERY_TITLE,
        description: I18N_KEYS.CAMPAIGN_CREATE.HCM_CLONE_STEP_EDIT_DELIVERY_DESCRIPTION,
      },
      {
        title: I18N_KEYS.CAMPAIGN_CREATE.HCM_CLONE_STEP_UPLOAD_MICROPLAN_TITLE,
        description: I18N_KEYS.CAMPAIGN_CREATE.HCM_CLONE_STEP_UPLOAD_MICROPLAN_DESCRIPTION,
      },
    ];
  }, [isStrategyCopyDraft]);

  // Strategies only apply to a single-round campaign, so this asks the same question the Delivery
  // Setup step asks rather than looking at the campaign type alone. A multi-round campaign of a
  // type that happens to declare strategies never sees that step, so it must not be gated on one.
  const usesDeliveryStrategies = useMemo(() => {
    const record = projectTypeMdms?.MdmsRes?.["HCM-PROJECT-TYPES"]?.projectTypes?.find((e) => e?.code === campaignData?.projectType);
    return usesDeliveryMethods(record, getRoundType(campaignData));
  }, [projectTypeMdms, campaignData]);

  const deliveryStrategyPending = useMemo(() => {
    // Campaign types that declare no delivery strategies keep the gating they have today.
    if (!usesDeliveryStrategies) return false;

    // Nothing is left to configure once the campaign is created, so the gate is spent. Without
    // this, a campaign created before its type offered strategies carries none and would have its
    // cards locked for good - there is no step left on this screen that could add them.
    if (campaignData?.status === "created") return false;

    // The strategy selection is saved when the user leaves the first delivery step, while the
    // conditions and resources are saved on finishing the second. Both steps sit behind the one
    // "Configure delivery strategy" card, so a draft abandoned between them still counts as
    // incomplete. Checking only the selection would unlock the later steps too early.
    const strategiesChosen = getCampaignDeliveryMethods(campaignData).length > 0;
    const deliveryRulesSaved = campaignData?.deliveryRules?.[0]?.cycles?.length > 0;
    return !(strategiesChosen && deliveryRulesSaved);
  }, [usesDeliveryStrategies, campaignData]);

  // True only when the delivery card offers to change an existing strategy, which is the same
  // condition that makes its button read "Edit delivery strategy". A new campaign has nothing
  // configured yet, and a created campaign edits its dates on a different screen - in both cases
  // there is no earlier configuration to invalidate, so no confirmation is needed. A copied
  // campaign arrives with its delivery rules already filled in, so it does ask.
  const isEditingDeliveryStrategy = useMemo(
    () => usesDeliveryStrategies && !deliveryStrategyPending && campaignData?.status !== "created" && !campaignData?.parentId,
    [usesDeliveryStrategies, deliveryStrategyPending, campaignData?.status, campaignData?.parentId]
  );

  // The uploaded sheet is prepared against the delivery strategy, so changing the strategy leaves
  // it describing a configuration the campaign no longer has - the same reason the app config is
  // worth warning about. Uses the test the upload card itself uses to decide whether its button
  // reads "Upload" or "Edit", so the warning and the card cannot disagree about what counts as
  // uploaded: a unified campaign carries one combined sheet under its own resource types, while
  // every other campaign carries one resource per sheet.
  const hasUploadedData = useMemo(() => {
    const resources = campaignData?.resources;
    if (!Array.isArray(resources) || resources.length === 0) return false;
    if (campaignData?.additionalDetails?.isUnifiedCampaign) {
      return resources.some((r) => r?.type === "unified-console" || r?.type === "unified-console-resources");
    }
    return true;
  }, [campaignData]);

  // MDMS call for Form Config to check if all forms are configured
  const schemaCode = `${CONSOLE_MDMS_MODULENAME}.FormConfig`;
  const { isLoading: isFormConfigLoading, data: formConfigData } = Digit.Hooks.useCustomAPIHook(
    Digit.Utils.campaign.getMDMSV2Criteria(
      tenantId,
      schemaCode,
      {
        project: campaignData?.campaignNumber,
      },
      `MDMSDATA-${schemaCode}-${campaignData?.campaignNumber}`,
      {
        enabled: !!campaignData?.campaignNumber,
        cacheTime: 0,
        staleTime: 0,
      }
    )
  );

  // Check if at least one form config has version > 1
  const isFormConfigured = useMemo(() => {
    if (!formConfigData?.length > 0) return false;
    const formConfigs = formConfigData;
    return formConfigs?.length > 0 && formConfigs?.filter((flow) => flow?.data?.active)?.some((item) => item?.data?.version > 1);
  }, [formConfigData]);

  // Using the checklist search hook to check if any checklists are configured
  const mdms_context_path = window?.globalConfigs?.getConfig("MDMS_V2_CONTEXT_PATH") || "mdms-v2";
  const { data: checklistData } = Digit.Hooks.campaign.useMDMSServiceSearch({
    url: `/${mdms_context_path}/v2/_search`,
    body: {
      MdmsCriteria: {
        tenantId: tenantId,
        schemaCode: `${CONSOLE_MDMS_MODULENAME}.ChecklistTemplates`,
        isActive: true,
        filters: {},
        limit: 1000,
      },
    },
    campaignName: campaignData?.campaignName,
    campaignType: campaignData?.projectType,
    serviceDefinitionLimit: 1,
    enabled: !!campaignData?.campaignName && !!campaignData?.projectType,
  });

  // Checking if any checklists are configured (have ServiceRequest in merged data)
  const isChecklistConfigured = useMemo(() => {
    return checklistData?.mdmsData?.some((item) => item?.ServiceRequest?.length > 0);
  }, [checklistData]);

  // Check if reports configuration exists for this campaign
  const { data: reportsConfigData } = Digit.Hooks.useCustomAPIHook({
    url: `/${mdms_context_path}/v2/_search`,
    body: {
      MdmsCriteria: {
        tenantId: tenantId,
        schemaCode: "airflow-configs.campaign-report-config",
        isActive: true,
        limit: 1,
        filters: {
          campaignIdentifier: campaignNumber,
        },
      },
    },
    config: {
      enabled: !!campaignNumber,
      select: (data) => data?.mdms,
    },
  });

  const isReportsConfigured = useMemo(() => {
    return reportsConfigData?.length > 0;
  }, [reportsConfigData]);


  useEffect(() => {
    if (campaignData) {
      setCampaignNumberInfo({ id: campaignData?.id, campaignNumber: campaignNumber });
    }
  }, [campaignData]);

  useEffect(() => {
    if (!campaignData) return;

    const cycleConfig = campaignData?.deliveryRules?.[0];
    const cycles = cycleConfig?.cycles || [];

    const formattedCycleData = cycles.map((cycle, idx) => {
      const startDate = cycle?.startDate ? new Date(cycle.startDate) : null;
      const endDate = cycle?.endDate ? new Date(cycle.endDate) : null;
      return {
        key: idx + 1,
        fromDate: startDate && !isNaN(startDate.getTime()) ? startDate.toISOString() : null,
        toDate: endDate && !isNaN(endDate.getTime()) ? endDate.toISOString() : null,
      };
    });

    const cycleConfgureDate = {
      cycle: cycles.length,
      deliveries: cycles?.[0]?.deliveries?.length || 0,
      isDisable: cycleConfig?.IsCycleDisable !== undefined ? cycleConfig.IsCycleDisable : false,
    };

    const campaignSessionData = {
      CampaignType: { code: campaignData?.projectType },
      CampaignName: campaignData?.campaignName,
      DateSelection: {
        startDate: Digit.DateUtils.ConvertEpochToDate(campaignData?.startDate)?.split("/")?.reverse()?.join("-"),
        endDate: Digit.DateUtils.ConvertEpochToDate(campaignData?.endDate)?.split("/")?.reverse()?.join("-"),
      },
      additionalDetails: {
        cycleData: formattedCycleData,
        cycleConfgureDate: cycleConfgureDate,
      },
      startDate: campaignData?.startDate,
      endDate: campaignData?.endDate,
      projectType: campaignData?.projectType,
      deliveryRules: campaignData?.deliveryRules,
      id: campaignData?.id,
    };

    const tranformedManagerUploadData = transformCampaignData(campaignData);
    const hierarchyData = {
      hierarchyType: BOUNDARY_HIERARCHY_TYPE,
      hierarchy: hierarchyDefinition?.BoundaryHierarchy?.[0],
    };
    setAdminConsole(campaignSessionData);
    setAdminUpload(tranformedManagerUploadData);
    setUploadId(hierarchyData);
    if (campaignData?.hierarchyType) {
      setHierarchy({ name: campaignData.hierarchyType });
    }
  }, [campaignData, BOUNDARY_HIERARCHY_TYPE, hierarchyDefinition?.BoundaryHierarchy?.[0]?.boundaryHierarchy]);

  const data = {
    cards: [
      {
        noCardStyle: true,
        sections: [
          {
            type: "COMPONENT",
            component: "ViewDetailComponent",
            noCardStyle: true,
            props: {
              headingName: t(I18N_KEYS.CAMPAIGN_CREATE.HCM_BOUNDARY_SELECT_HEADING),
              desc: t(I18N_KEYS.CAMPAIGN_CREATE.HCM_SELECT_BOUNDARY_DESC),
              buttonId: campaignData?.boundaries?.length > 0 ? `campaign-details-page-button-edit-selecting-boundaries` : `campaign-details-page-button-selecting-boundaries`,
              buttonLabel:
                campaignData?.status === "created" || campaignData?.parentId
                  ? t(I18N_KEYS.CAMPAIGN_CREATE.HCM_UPDATE_BOUNDARIES)
                  : campaignData?.boundaries?.length > 0
                  ? t(I18N_KEYS.CAMPAIGN_CREATE.HCM_EDIT_BOUNDARY_BUTTON)
                  : t(I18N_KEYS.CAMPAIGN_CREATE.HCM_SELECT_BOUNDARY_BUTTON),
              navLink:
                campaignData?.status === "created" || campaignData?.parentId
                  ? `update-campaign?key=1&parentId=${campaignData?.id}&campaignName=${campaignData?.campaignName}&campaignNumber=${campaignData?.campaignNumber}&isUnifiedCampaign=${campaignData?.additionalDetails?.isUnifiedCampaign}`
                  : `setup-campaign?key=5&summary=false&submit=true&campaignNumber=${campaignData?.campaignNumber}&id=${campaignData?.id}&draft=${isDraft}&isDraft=true`,
              type: campaignData?.boundaries?.length > 0 || campaignData?.parentId ? "secondary" : "primary",
              icon: <GlobeLocationPin fill={"#c84c0e"} />,
              isDraftCampaign: isDraftCampaign || campaignData?.status === "drafted",
            },
          },
        ],
      },
      {
        noCardStyle: true,
        sections: [
          {
            type: "COMPONENT",
            component: "ViewDetailComponent",
            noCardStyle: true,
            props: {
              headingName: t(I18N_KEYS.CAMPAIGN_CREATE.HCM_DELIVERY_HEADING),
              desc: t(I18N_KEYS.CAMPAIGN_CREATE.HCM_DELIVERY_DESC),
              buttonLabel:
                campaignData?.status === "created" || campaignData?.parentId
                  ? t(I18N_KEYS.CAMPAIGN_CREATE.HCM_EDIT_DELIVERY_DATES)
                  : campaignData?.deliveryRules?.[0]?.cycles?.length > 0
                  ? t(I18N_KEYS.CAMPAIGN_CREATE.HCM_EDIT_DELIVERY_BUTTON)
                  : t(I18N_KEYS.CAMPAIGN_CREATE.HCM_DELIVERY_BUTTON),
              buttonId:
                campaignData?.status === "created" || campaignData?.parentId
                  ? `campaign-details-page-button-edit-delivery-strategy`
                  : campaignData?.deliveryRules?.[0]?.cycles?.length > 0
                  ? `campaign-details-page-button-edit-delivery-strategy`
                  : `campaign-details-page-button-delivery-strategy`,
              navLink:
                campaignData?.status === "created" || campaignData?.parentId
                  ? `update-dates-boundary?id=${campaignData?.id}&campaignName=${campaignData?.campaignName}&projectId=${campaignData?.projectId}&campaignNumber=${campaignData?.campaignNumber}`
                  : `setup-campaign?key=7&summary=false&submit=true&campaignNumber=${campaignData?.campaignNumber}&id=${campaignData?.id}&draft=${isDraft}&isDraft=true&projectType=${campaignData?.projectType}`,
              type: campaignData?.deliveryRules?.[0]?.cycles?.length > 0 ? "secondary" : "primary",
              icon: <OutpatientMed />,
              // Changing the strategy invalidates whatever was built on top of it, so ask for
              // confirmation once any of that exists - the app configuration, the uploaded sheet,
              // or both. Either one on its own is enough to warrant the warning.
              onButtonClick:
                isEditingDeliveryStrategy && (isFormConfigured || hasUploadedData) ? (link) => setPendingStrategyEdit(link) : undefined,
            },
          },
        ],
      },
      {
        noCardStyle: true,
        sections: [
          {
            type: "COMPONENT",
            component: "ViewDetailComponent",
            noCardStyle: true,
            props: (() => {
              const isOngoingCampaign =
                (campaignData?.status === "created" || campaignData?.parentId) &&
                campaignData?.startDate < Date.now();
              return {
                headingName: t(I18N_KEYS.CAMPAIGN_CREATE.HCM_MOBILE_APP_HEADING),
                desc: t(I18N_KEYS.CAMPAIGN_CREATE.HCM_MOBILE_APP_DESC),
                buttonLabel: isOngoingCampaign
                  ? t(I18N_KEYS.CAMPAIGN_CREATE.HCM_VIEW_MOBILE_APP_BUTTON)
                  : isFormConfigured
                  ? t(I18N_KEYS.CAMPAIGN_CREATE.HCM_EDIT_MOBILE_APP_BUTTON)
                  : t(I18N_KEYS.CAMPAIGN_CREATE.HCM_MOBILE_APP_BUTTON),
                buttonId: isOngoingCampaign
                  ? `campaign-details-page-button-view-mobile-app`
                  : isFormConfigured
                  ? `campaign-details-page-button-edit-mobile-app`
                  : `campaign-details-page-button-setup-mobile-app`,
                type: isFormConfigured ? "secondary" : "primary",
                navLink: `new-app-modules?projectType=${campaignData?.projectType}&campaignNumber=${campaignData?.campaignNumber}&tenantId=${tenantId}${isOngoingCampaign ? "&viewMode=true" : ""}`,
                icon: (
                  <AdUnits fill={usesDeliveryStrategies && (campaignData?.boundaries?.length <= 0 || deliveryStrategyPending) ? "#c5c5c5" : "#C84C0E"} />
                ),
                disabled: usesDeliveryStrategies && (campaignData?.boundaries?.length <= 0 || deliveryStrategyPending),
              };
            })(),
          },
        ],
      },
      ...(campaignData?.additionalDetails?.isUnifiedCampaign
        ? [
            {
              noCardStyle: true,
              sections: [
                {
                  type: "COMPONENT",
                  component: "ViewDetailComponent",
                  noCardStyle: true,
                  props: {
                    headingName: t(I18N_KEYS.CAMPAIGN_CREATE.HCM_UPLOAD_UNIFIED_DATA_HEADING),
                    desc: t(I18N_KEYS.CAMPAIGN_CREATE.HCM_UPLOAD_UNIFIED_DATA_DESC),
                    buttonLabel: campaignData?.resources?.some(
                      (r) => r.type === "unified-console" || r.type === "unified-console-resources"
                    )
                      ? t(I18N_KEYS.CAMPAIGN_CREATE.HCM_EDIT_UPLOAD_DATA_BUTTON)
                      : t(I18N_KEYS.CAMPAIGN_CREATE.HCM_UPLOAD_DATA_BUTTON),
                    buttonId: campaignData?.resources?.some(
                      (r) => r.type === "unified-console" || r.type === "unified-console-resources"
                    )
                      ? `campaign-details-page-button-unified-console-data-edit`
                      : `campaign-details-page-button-unified-console-data-upload`,
                    navLink: `unified-upload-screen?key=1&campaignName=${campaignData?.campaignName}&campaignNumber=${campaignData?.campaignNumber}`,
                    type: campaignData?.resources?.some((r) => r.type === "unified-console" || r.type === "unified-console-resources")
                      ? "secondary"
                      : "primary",
                    icon: (
                      <UploadCloud
                        fill={
                          campaignData?.boundaries?.length <= 0 || deliveryStrategyPending || campaignData?.status === "created" || campaignData?.parentId
                            ? "#c5c5c5"
                            : "#C84C0E"
                        }
                      />
                    ),
                    disabled: campaignData?.boundaries?.length <= 0 || deliveryStrategyPending || campaignData?.status === "created" || campaignData?.parentId,
                  },
                },
              ],
            },
          ]
        : [
            {
              noCardStyle: true,
              sections: [
                {
                  type: "COMPONENT",
                  component: "ViewDetailComponent",
                  noCardStyle: true,
                  props: {
                    headingName: t(I18N_KEYS.CAMPAIGN_CREATE.HCM_UPLOAD_DATA_HEADING),
                    desc: t(I18N_KEYS.CAMPAIGN_CREATE.HCM_UPLOAD_DATA_DESC),
                    buttonLabel: campaignData?.resources?.length > 0 ? t(I18N_KEYS.CAMPAIGN_CREATE.HCM_EDIT_UPLOAD_DATA_BUTTON) : t(I18N_KEYS.CAMPAIGN_CREATE.HCM_UPLOAD_DATA_BUTTON),
                    buttonId: campaignData?.resources?.length > 0 ? `campaign-details-page-button-edit-data` : `campaign-details-page-button-upload-data`,
                    navLink: `upload-screen?key=1&campaignName=${campaignData?.campaignName}&campaignNumber=${campaignData?.campaignNumber}`,
                    type: campaignData?.resources?.length > 0 ? "secondary" : "primary",
                    icon: (
                      <UploadCloud
                        fill={
                          campaignData?.boundaries?.length <= 0 || deliveryStrategyPending || campaignData?.status === "created" || campaignData?.parentId
                            ? "#c5c5c5"
                            : "#C84C0E"
                        }
                      />
                    ),
                    disabled: campaignData?.boundaries?.length <= 0 || deliveryStrategyPending || campaignData?.status === "created" || campaignData?.parentId,
                  },
                },
              ],
            },
          ]),
      ...(campaignData?.boundaries?.length <= 0 || (campaignData?.status !== "created" && !campaignData?.parentId)
        ? []
        : [
            {
              noCardStyle: true,
              sections: [
                {
                  type: "COMPONENT",
                  component: "ViewDetailComponent",
                  noCardStyle: true,
                  props: {
                    headingName: t(I18N_KEYS.CAMPAIGN_CREATE.HCM_SETUP_ATTENDANCE_HEADING),
                    desc: t(I18N_KEYS.CAMPAIGN_CREATE.HCM_SETUP_ATTENDANCE_DESC),
                    buttonLabel: t(I18N_KEYS.CAMPAIGN_CREATE.HCM_SETUP_ATTENDANCE_BUTTON),
                    buttonId: "campaign-details-page-button-setup-attendance",
                    navLink: `setup-attendance?campaignName=${campaignData?.campaignName}&campaignNumber=${campaignData?.campaignNumber}&tenantId=${tenantId}`,
                    type: "primary",
                    icon: <Groups fill={"#C84C0E"} width={"40px"} height={"40px"} />,
                  },
                },
              ],
            },
          ]),
      {
        noCardStyle: true,
        sections: [
          {
            type: "COMPONENT",
            component: "ViewDetailComponent",
            noCardStyle: true,
            props: {
              headingName: t(I18N_KEYS.CAMPAIGN_CREATE.HCM_UPLOAD_LOCALIZATION_DATA_HEADING),
              desc: t(I18N_KEYS.CAMPAIGN_CREATE.HCM_UPLOAD_LOCALIZATION_DATA_DESC),
              buttonLabel: t(I18N_KEYS.CAMPAIGN_CREATE.HCM_UPLOAD_LOCALIZATIONS_DATA_BUTTON),
              buttonId: `campaign-details-page-button-localizations-data-upload`,
              navLink: `localization-add?campaignNumber=${campaignData?.campaignNumber}&campaignName=${campaignData?.campaignName}`,
              navLink: `localization-add?campaignNumber=${campaignData?.campaignNumber}&campaignName=${campaignData?.campaignName}`,
              type: "primary",
              type: "primary",
              icon: <Translate fill={"#C84C0E"} width={"40px"} height={"40px"}/>,
              disabled: false,
            },
          },
        ],
      },
      {
        noCardStyle: true,
        sections: [
          {
            type: "COMPONENT",
            component: "ViewDetailComponent",
            noCardStyle: true,
            props: {
              headingName: t(I18N_KEYS.CAMPAIGN_CREATE.HCM_CHECKLIST_HEADING),
              desc: t(I18N_KEYS.CAMPAIGN_CREATE.HCM_CHECKLIST_DESC),
              buttonLabel: isChecklistConfigured ? t(I18N_KEYS.CAMPAIGN_CREATE.HCM_EDIT_CHECKLIST_BUTTON) : t(I18N_KEYS.CAMPAIGN_CREATE.HCM_CHECKLIST_BUTTON),
              buttonId: isChecklistConfigured ? `campaign-details-page-button-edit-checklist` : `campaign-details-page-button-checklist`,
              type: isChecklistConfigured ? "secondary" : "primary",
              navLink: `checklist/search?name=${campaignData?.campaignName}&campaignId=${campaignData?.id}&projectType=${campaignData?.projectType}&campaignNumber=${campaignData?.campaignNumber}`,
              icon: <ListAltCheck />,
            },
          },
        ],
      },
      {
        noCardStyle: true,
        sections: [
          {
            type: "COMPONENT",
            component: "ViewDetailComponent",
            noCardStyle: true,
            props: (() => {
              const isOngoingCampaign =
                (campaignData?.status === "created" || campaignData?.parentId) &&
                campaignData?.startDate < Date.now();
              return {
                headingName: t(I18N_KEYS.CAMPAIGN_CREATE.HCM_REPORTS_CONFIGURATION_HEADING),
                desc: t(I18N_KEYS.CAMPAIGN_CREATE.HCM_REPORTS_CONFIGURATION_DESC),
                buttonLabel: isReportsConfigured
                    ? t(I18N_KEYS.CAMPAIGN_CREATE.HCM_EDIT_REPORTS_CONFIGURATION_BUTTON)
                    : t(I18N_KEYS.CAMPAIGN_CREATE.HCM_REPORTS_CONFIGURATION_BUTTON),
                buttonId: isReportsConfigured
                    ? `campaign-details-page-button-edit-reports-configuration`
                    : `campaign-details-page-button-reports-configuration`,
                type: isReportsConfigured ? "secondary" : "primary",
                navLink: `reports-configuration?campaignNumber=${campaignData?.campaignNumber}&projectType=${campaignData?.projectType}&tenantId=${tenantId}${isReportsConfigured ? "&edit=true" : ""}`,
                icon: <CustomSVG.DocumentIconSolid fill={isOngoingCampaign ? "#c5c5c5" : "#C84C0E"} width={"40px"} height={"40px"} />,
                disabled: isOngoingCampaign,
              };
            })(),
          },
        ],
      },
    ],
  };

  const reqUpdate = {
    url: `/project-factory/v1/project-type/update`,
    params: {},
    body: {},
    config: {
      enabled: false,
    },
  };

  const mutationUpdate = Digit.Hooks.useCustomAPIMutationHook(reqUpdate);

  const validateCampaignDates = (cycles, campaignData) => {
    const sortedCycles = [...cycles].sort((a, b) => a.startDate - b.startDate);

    const firstCycleStart = new Date(sortedCycles[0]?.startDate);
    const lastCycleEnd = new Date(sortedCycles[sortedCycles.length - 1]?.endDate);

    const campaignStart = new Date(campaignData?.startDate);
    const campaignEnd = new Date(campaignData?.endDate);

    // Normalize all dates to remove the time portion
    const toDateOnly = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());

    const first = toDateOnly(firstCycleStart);
    const last = toDateOnly(lastCycleEnd);
    const campaignS = toDateOnly(campaignStart);
    const campaignE = toDateOnly(campaignEnd);
    return campaignS <= first && campaignE >= last;
  };

  // A copy keeps the cycle dates of the campaign it came from, so until the delivery strategy is
  // edited they fall outside this campaign's own dates. Submitting then only raises the
  // invalid-dates toast, so the button is held closed until they are put right. This holds back a
  // copy only; every other campaign still submits and is told what is wrong, as before.
  const copiedDatesPending = useMemo(() => {
    if (!isStrategyCopyDraft) return false;
    const cycles = campaignData?.deliveryRules?.[0]?.cycles;
    // Nothing configured yet is already covered by the checks beside this one, and
    // validateCampaignDates expects a list
    if (!Array.isArray(cycles) || cycles.length === 0) return false;
    return !validateCampaignDates(cycles, campaignData);
  }, [isStrategyCopyDraft, campaignData]);

  const onsubmit = async () => {
    if (isSubmitting) return;
    const valideDates = validateCampaignDates(campaignData?.deliveryRules?.[0]?.cycles, campaignData);
    if (!valideDates) {
      setShowToast({ key: "error", label: "INVALID_DATES" });
      return;
    }
    setIsSubmitting(true);
    mutationUpdate.mutate(
      {
        url: `/project-factory/v1/project-type/update`,
        body: transformUpdateCreateData({ campaignData }),
        config: {
          enabled: true,
        },
      },
      {
        onSuccess: async (data) => {
          sessionStorage.setItem("HCM_SELECTED_TAB_INDEX", "1"); // Set to upcoming tab
          navigate(
            `/${window.contextPath}/employee/campaign/response?isSuccess=${true}&campaignId=${data?.CampaignDetails?.campaignNumber}`,
            {
              state: {
                message: t(I18N_KEYS.COMMON.ES_CAMPAIGN_CREATE_SUCCESS_RESPONSE),
                text: t(I18N_KEYS.COMMON.ES_CAMPAIGN_CREATE_SUCCESS_RESPONSE_TEXT),
                info: t(I18N_KEYS.COMMON.ES_CAMPAIGN_SUCCESS_INFO_TEXT),
                secondaryActionLabel: "BACK_TO__CAMPAIGN_HOME",
                secondaryActionLink: `/${window.contextPath}/employee`,
                actionLabel: "GO_TO_MY_CAMPAIGNS",
                actionLink: `/${window?.contextPath}/employee/campaign/my-campaign-new`,
                primaryActionVariation:"primary",
                footerClassName:"campaign-response-screen"
              },
            }
          );
        },
        onError: (error, result) => {
          setIsSubmitting(false);
          const errorCode = error?.response?.data?.Errors?.[0]?.code;
          setShowToast({ key: "error", label: errorCode ? t(errorCode) : t(I18N_KEYS.CAMPAIGN_CREATE.ERROR_CREATE_CAMPAIGN) });
        },
      }
    );
  };

  const onDownloadCredentails = async (data) => {
    try {
      const tenantId = Digit.ULBService.getCurrentTenantId();
      const responseTemp = await Digit.CustomService.getResponse({
        url: `/project-factory/v1/data/_download`,
        params: {
          tenantId: tenantId,
          campaignId: campaignData?.id,
          type: "userCredential",
          hierarchyType: campaignData?.hierarchyType,
        },
      });

      const response = responseTemp?.GeneratedResource?.map((i) => i?.fileStoreid);

      if (response?.[0]) {
        downloadExcelWithCustomName({
          fileStoreId: response[0],
          customName: "userCredential",
        });
      } else {
        console.error("No file store ID found for user credentials");
      }
    } catch (error) {
      console.error("Error downloading user credentials:", error);
    }
  };

  const onDownloadApp = () => {
    setShowQRPopUp(true);
  };

  if (isLoading || isFormConfigLoading || isPolling) {
    // The loading state carries the same landmark and heading as the loaded one, so a slow load
    // does not leave a screen reader with no main region and no heading (axe landmark-one-main /
    // page-has-heading-one).
    return (
      <main style={{ display: "contents" }}>
        <h1 style={srOnlyStyle}>{t(I18N_KEYS.PAGES.VIEW_DETAILS)}</h1>
        <Loader page={true} variant={"PageLoader"} />
      </main>
    );
  }

  const isMutationLoading = isSubmitting;

  const week = `${convertEpochToNewDateFormat(campaignData?.startDate)} - ${convertEpochToNewDateFormat(campaignData?.endDate)}`;

  const closeToast = () => {
    setShowToast(null);
  };

  return (
    // <main> with display: contents: the employee layout has no main landmark (axe landmark-one-main /
    // region); display: contents keeps the layout exactly as before
    <main style={{ display: "contents" }}>
      {isMutationLoading && <Loader page={true} variant={"OverlayLoader"} loaderText={t(I18N_KEYS.COMPONENTS.HCM_CAMPAIGN_CREATION_PROGRESS)}/>}
      <div className="campaign-details-header">
        <div style={{ display: "flex", alignItems: "baseline", gap: "1rem" }}>
          {/* h1: the campaign name is the page heading (axe page-has-heading-one) */}
          <HeaderComponent className={"date-header"}>
            <h1 style={{ margin: 0 }} className={"date-header-h1"}>{campaignData?.campaignName}</h1>
          </HeaderComponent>
          {campaignData?.status !== "created" && (
            <div
              className="hover"
              id={"campaign-details-edit-campaign-name"}
              // Keyboard access for the pencil icon: Tab reaches it, Enter/Space click it.
              role="button"
              tabIndex={0}
              aria-label={`${t(I18N_KEYS.APP_CONFIGURATION.EDIT)}: ${campaignData?.campaignName || ""}`}
              onKeyDown={activateOnKey}
              onClick={() => {
                navigate(
                  `/${window.contextPath}/employee/campaign/create-campaign?key=2&editName=${true}&id=${campaignData?.id}&draft=${isDraft}`
                );
              }}
            >
              <Edit />
            </div>
          )}
        </div>
        <div style={{ display: "flex" }}>
          <Tag label={t(campaignData?.projectType)} showIcon={false} className={"campaign-view-tag"} type={"warning"} stroke={true}></Tag>
          {campaignData?.deliveryRules?.[0]?.cycles?.length >= 1 && (
            <Tag
              label={campaignData?.deliveryRules?.[0]?.cycles?.length > 1 ? t(I18N_KEYS.CAMPAIGN_CREATE.HCM_MULTIROUND) : t(I18N_KEYS.COMMON.HCM_SINGLE_ROUND)}
              showIcon={false}
              className={"campaign-view-tag"}
              type={"monochrome"}
              stroke={true}
            />
          )}
        </div>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
        <div className="dates" style={{fontSize:"16px"}}>{week}</div>
        <div
          className="hover"
          style={{ height: "20px", width: "20px",display:"flex",alignItems:"center",justifyContent:"center",marginTop:"6px" }}
          // Keyboard access for the pencil icon: Tab reaches it, Enter/Space click it.
          role="button"
          tabIndex={0}
          aria-label={`${t(I18N_KEYS.APP_CONFIGURATION.EDIT)}: ${week || ""}`}
          onKeyDown={activateOnKey}
          onClick={() => {
            if (campaignData?.status === "created") {
              navigate(
                `/${window.contextPath}/employee/campaign/update-dates-boundary?id=${campaignData?.id}&campaignName=${campaignData?.campaignName}&campaignNumber=${campaignData?.campaignNumber}`
              );
            } else {
              navigate(
                `/${window.contextPath}/employee/campaign/create-campaign?key=3&editName=${true}&id=${campaignData?.id}&draft=${isDraft}`
              );
            }
          }}
          id={"campaign-details-edit-campaign-dates"}
        >
          <Edit width={"18"} height={"18"} />
        </div>
        <span style={{ color: "#D6D5D4", fontWeight: "300", fontSize: "32px", lineHeight: 1 }}>|</span>
        <div className="dates" style={{fontSize:"16px"}}>{t(campaignData?.hierarchyType)}</div>
        {campaignData?.status !== "created" && (
          <div
            className="hover"
            style={{ height: "20px", width: "20px",display:"flex",alignItems:"center",justifyContent:"center",marginTop:"6px"}}
            // Keyboard access for the pencil icon: Tab reaches it, Enter/Space click it.
            role="button"
            tabIndex={0}
            aria-label={`${t(I18N_KEYS.APP_CONFIGURATION.EDIT)}: ${t(campaignData?.hierarchyType) || ""}`}
            onKeyDown={activateOnKey}
            onClick={() => {
              navigate(
                `/${window.contextPath}/employee/campaign/create-campaign?key=4&editName=${true}&id=${campaignData?.id}&draft=${isDraft}`
              );
            }}
            id={"campaign-details-edit-hierarchy"}
          >
            <Edit width={"18"} height={"18"} />
          </div>
        )}
      </div>
      <div className="detail-desc">{t(I18N_KEYS.CAMPAIGN_CREATE.HCM_VIEW_DETAILS_DESCRIPTION)}</div>
      {clonedCampaignSteps && (
        <AlertCard
          variant="info"
          inline={true}
          className="cloned-campaign-steps"
          label={t(I18N_KEYS.CAMPAIGN_CREATE.HCM_CLONE_STEPS_HEADING)}
          additionalElements={clonedCampaignSteps.flatMap((step, index) => [
            ...(index > 0
              ? [
                  <ArrowForward
                    key={`cloned-step-arrow-${index}`}
                    className="cloned-campaign-steps-arrow"
                    width="16"
                    height="16"
                    fill="#505A5F"
                  />,
                ]
              : []),
            <div key={step.title} className="cloned-campaign-step">
              <span className="cloned-campaign-step-number">{index + 1}</span>
              <div className="cloned-campaign-step-text">
                <div className="cloned-campaign-step-title">{t(step.title)}</div>
                <div className="cloned-campaign-step-description">{t(step.description)}</div>
              </div>
            </div>
          ])}
        />
      )}
      <div className="campaign-summary-container">
        <ViewComposer data={data} />
      </div>
      <Footer
        actionFields={
          campaignData?.status !== "created" && !campaignData?.parentId
            ? [
                <Button
                  icon="CheckCircleOutline"
                  id={"campaign-details-page-final-save-campaign"}
                  label={t(I18N_KEYS.CAMPAIGN_CREATE.HCM_CREATE_CAMPAIGN)}
                  title={t(I18N_KEYS.CAMPAIGN_CREATE.HCM_CREATE_CAMPAIGN)}
                  onClick={onsubmit}
                  isDisabled={
                    isMutationLoading ||
                    campaignData?.boundaries?.length === 0 ||
                    campaignData?.deliveryRules?.length === 0 ||
                    campaignData?.deliveryRules?.some((rule) => rule?.cycles?.length === 0) ||
                    campaignData?.resources?.length === 0 ||
                    copiedDatesPending
                  }
                  type="button"
                  variation="primary"
                />,
              ]
            : [
                <Button
                  icon="CloudDownload"
                  label={t(I18N_KEYS.CAMPAIGN_CREATE.HCM_DOWNLOAD_CREDENTIALS)}
                  title={t(I18N_KEYS.CAMPAIGN_CREATE.HCM_DOWNLOAD_CREDENTIALS)}
                  onClick={() => onDownloadCredentails(campaignData)}
                  type="button"
                  variation="primary"
                  id={"campaign-details-page-final-download-credentials"}
                />,
                <Button icon="CloudDownload" label={t(I18N_KEYS.CAMPAIGN_CREATE.HCM_DOWNLOAD_APP)} title={t(I18N_KEYS.CAMPAIGN_CREATE.HCM_DOWNLOAD_APP)} onClick={onDownloadApp} type="button" variation="primary" id={"campaign-details-page-final-download-app"}/>,
              ]
        }
        maxActionFieldsAllowed={5}
        setactionFieldsToRight={true}
      />
      {showQRPopUp && <QRButton setShowQRPopUp={setShowQRPopUp} />}
      {/* Confirms the copy on the campaign it created, rather than on the listing the user came
          from, so the message arrives with the screen they have to act on. An alert popup draws a
          centred icon, a heading and a message, and no close icon of its own - the Continue button
          and a click outside are the ways out, both of which simply dismiss it. */}
      {showClonedPopup && (
        <PopUp
          type="alert"
          className="clone-success-popup"
          customIcon="CheckCircle"
          iconFill="#00703C"
          alertHeading={t(I18N_KEYS.CAMPAIGN_CREATE.HCM_CLONE_SUCCESS_HEADING)}
          alertMessage={t(I18N_KEYS.CAMPAIGN_CREATE.HCM_CLONE_SUCCESS_DESCRIPTION, {
            campaignName: campaignData?.campaignName || "",
          })}
          onOverlayClick={() => setShowClonedPopup(false)}
          onClose={() => setShowClonedPopup(false)}
          footerclassName={"clone-success-popup-footer"}
          equalWidthButtons={true}
          footerChildren={[
            <Button
              key="clone-success-continue"
              type="button"
              size="large"
              variation="primary"
              label={t(I18N_KEYS.CAMPAIGN_CREATE.HCM_CLONE_SUCCESS_ACTION)}
              title={t(I18N_KEYS.CAMPAIGN_CREATE.HCM_CLONE_SUCCESS_ACTION)}
              onClick={() => setShowClonedPopup(false)}
              id="campaign-details-clone-success-continue"
            />,
          ]}
        />
      )}
      {pendingStrategyEdit && (
        <PopUp
          className="hierarchy-change-popup"
          type="alert"
          alertHeading={t("HCM_EDIT_DELIVERY_STRATEGY_WARNING_HEADING")}
          alertMessage={t("HCM_EDIT_DELIVERY_STRATEGY_WARNING_TEXT")}
          onOverlayClick={() => setPendingStrategyEdit(null)}
          onClose={() => setPendingStrategyEdit(null)}
          footerclassName={"hierarchy-change-popup-footer"}
          equalWidthButtons={true}
          footerChildren={[
            <Button
              key="cancel"
              type="button"
              size="large"
              variation="secondary"
              label={t(I18N_KEYS.COMMON.CANCEL)}
              title={t(I18N_KEYS.COMMON.CANCEL)}
              onClick={() => setPendingStrategyEdit(null)}
            />,
            <Button
              key="confirm"
              type="button"
              size="large"
              variation="primary"
              label={t(I18N_KEYS.CAMPAIGN_CREATE.HCM_CAMPAIGN_PROCEED)}
              title={t(I18N_KEYS.CAMPAIGN_CREATE.HCM_CAMPAIGN_PROCEED)}
              onClick={() => {
                const link = pendingStrategyEdit;
                setPendingStrategyEdit(null);
                // Same expression the card's own navigation uses. A drafted campaign opened straight
                // from its details page carries no router state, so the status has to be read too.
                navigate(`/${window.contextPath}/employee/campaign/${link}`, {
                  state: { isDraftCampaign: isDraftCampaign || campaignData?.status === "drafted" },
                });
              }}
            />,
          ]}
          showAlertAsSvg={true}
        />
      )}
      {showToast && (
        <Toast
          type={
            showToast?.key === "error" ? "error" : showToast?.key === "info" ? "info" : showToast?.key === "warning" ? "warning" : "success"
          }
          label={t(showToast?.label)}
          transitionTime={showToast.transitionTime}
          onClose={closeToast}
        />
      )}
    </main>
  );
};

export default CampaignDetails;
