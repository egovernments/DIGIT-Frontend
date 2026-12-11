import React, { useState, useEffect, Fragment, useReducer, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router-dom";
import { LabelFieldPair } from "@egovernments/digit-ui-react-components";
import { Button, Card, Dropdown, MultiSelectDropdown, Toast,HeaderComponent } from "@egovernments/digit-ui-components";
import BoundaryWithDate from "./BoundaryWithDate";
import { CONSOLE_MDMS_MODULENAME } from "../Module";
import { I18N_KEYS } from "../utils/i18nKeyConstants";
import useCampaignStore from "../hooks/useCampaignStore";
import { getCampaignDeliveryMethods } from "../utils/deliveryMethods";

const initialState = (projectData) => {
  return projectData;
};

const reducer = (state, action) => {
  switch (action.type) {
    case "RELOAD":
      return initialState(action.projectData);
      break;
    case "START_DATE":
      return state.map((item, index) => {
        if (item?.id === action?.item?.id) {
          return {
            ...item,
            startDate: Digit.Utils.pt.convertDateToEpoch(action?.date, "dayStart"),
          };
        }
        return item;
      });
      break;
    case "END_DATE":
      return state.map((item, index) => {
        if (item?.id === action?.item?.id) {
          return {
            ...item,
            endDate: Digit.Utils.pt.convertDateToEpoch(action?.date),
          };
        }
        return item;
      });
      break;
    case "CYCLE_START_DATE":
      const cycleStartRemap = action?.cycles?.map((item, index) => {
        if (item?.id === action?.cycleIndex) {
          return {
            ...item,
            startDate: Digit.Utils.pt.convertDateToEpoch(action?.date, "dayStart"),
          };
        }
        return item;
      });
      return state?.map((item, index) => {
        if (item?.id === action?.item?.id) {
          return {
            ...item,
            additionalDetails: {
              ...item?.additionalDetails,
              projectType: {
                ...item?.additionalDetails?.projectType,
                cycles: cycleStartRemap,
              },
            },
          };
        }
        return item;
      });
      break;
    case "CYCLE_END_DATE":
      const cycleEndRemap = action?.cycles?.map((item, index) => {
        if (item?.id === action?.cycleIndex) {
          return {
            ...item,
            endDate: Digit.Utils.pt.convertDateToEpoch(action?.date),
          };
        }
        return item;
      });
      return state?.map((item, index) => {
        if (item?.id === action?.item?.id) {
          return {
            ...item,
            additionalDetails: {
              ...item?.additionalDetails,
              projectType: {
                ...item?.additionalDetails?.projectType,
                cycles: cycleEndRemap,
              },
            },
          };
        }
        return item;
      });
      break;
    case "DELETE_BOUNDARY":
      return state.filter((item) => item?.id !== action?.item?.id);
      break;
    default:
      return state;
      break;
  }
};

const DateWithBoundary = ({ onSelect, formData, ...props }) => {
  const { t } = useTranslation();
  const tenantId = Digit.ULBService.getCurrentTenantId();
  const [storedHierarchy] = useCampaignStore("HCM_CAMPAIGN_SELECTED_HIERARCHY", null);
  const [uploadIdData] = useCampaignStore("HCM_CAMPAIGN_MANAGER_UPLOAD_ID", null);
  const searchParams = new URLSearchParams(location.search);
  const campaignNumber = searchParams.get("campaignNumber");
  const campaignId = searchParams.get("id");
  const { state } = useLocation();
  const historyState = window.history.state;
  const [selectedBoundaries, setSelectedBoundaries] = useState(null);

  // Fetch campaign data first so its hierarchyType can drive all hierarchy-dependent calls
  const reqCriteriaProject = {
    url: `/project-factory/v1/project-type/search`,
    body: {
      CampaignDetails: {
        tenantId: tenantId,
        ids: [campaignId],
      },
    },
    config: {
      enabled: !!campaignId,
      select: (data) => {
        return data?.CampaignDetails?.[0];
      },
    },
  };
  const { isLoading: campaignDataLoading, data: campaignData } = Digit.Hooks.useCustomAPIHook(reqCriteriaProject);

  // Decides whether each date row below is labelled as a cycle or as the delivery date range.
  const usesDeliveryStrategies = useMemo(() => getCampaignDeliveryMethods(campaignData).length > 0, [campaignData]);

  // Campaign API is the authoritative source; session keys are fallbacks for the create flow
  const BOUNDARY_HIERARCHY_TYPE = campaignId
    ? campaignData?.hierarchyType
    : campaignData?.hierarchyType || storedHierarchy?.name || uploadIdData?.hierarchyType;

  // Load boundary localizations so hierarchy level labels (e.g. NIGERIA_COUNTRY) are translated
  const stateCode = Digit.ULBService.getStateId();
  const language = Digit.StoreData.getCurrentLanguage();
  const boundaryModuleCode = useMemo(
    () => (BOUNDARY_HIERARCHY_TYPE ? [`boundary-${BOUNDARY_HIERARCHY_TYPE}`] : []),
    [BOUNDARY_HIERARCHY_TYPE]
  );
  Digit.Services.useStore({
    stateCode,
    moduleCode: boundaryModuleCode,
    language,
    modulePrefix: "hcm",
    enabled: boundaryModuleCode.length > 0,
  });
  const { isLoading, data: HierarchySchema } = Digit.Hooks.useCustomMDMS(
    tenantId,
    CONSOLE_MDMS_MODULENAME,
    [{ name: "HierarchySchema" }],
    { select: (MdmsRes) => MdmsRes },
    { schemaCode: `${CONSOLE_MDMS_MODULENAME}.HierarchySchema` }
  );

  const reqCriteria = {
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
      select: (data) => {
        return data?.BoundaryHierarchy?.[0];
      },
    },
  };
  const { data: hierarchyDefinition } = Digit.Hooks.useCustomAPIHook(reqCriteria);

  const lowestHierarchy = useMemo(() => {
    // Try MDMS first
    const schemas = HierarchySchema?.[CONSOLE_MDMS_MODULENAME]?.HierarchySchema || [];
    const fromMdms = schemas.find((item) => item.hierarchy === BOUNDARY_HIERARCHY_TYPE)?.lowestHierarchy;
    if (fromMdms) return fromMdms;
    // Fallback: derive from boundary hierarchy definition (leaf = type not used as any other's parent)
    const boundaryHierarchy = hierarchyDefinition?.boundaryHierarchy || [];
    if (!boundaryHierarchy.length) return undefined;
    const typesUsedAsParent = new Set(boundaryHierarchy.map((b) => b.parentBoundaryType).filter(Boolean));
    const leaf = boundaryHierarchy.find((b) => !typesUsedAsParent.has(b.boundaryType));
    return leaf?.boundaryType;
  }, [HierarchySchema, BOUNDARY_HIERARCHY_TYPE, hierarchyDefinition]);
  const [hierarchyTypeDataresult, setHierarchyTypeDataresult] = useState([]);
  const [selectedLevel, setSelectedLevel] = useState(null);
  const [filteredBoundaries, setFilteredBoundaries] = useState([]);
  const [targetBoundary, setTargetBoundary] = useState([]);
  const [projectData, setProjectData] = useState(null);
  const [dateReducer, dateReducerDispatch] = useReducer(reducer, initialState(projectData));
  const [showToast, setShowToast] = useState(null);

  useEffect(() => {
    onSelect("dateWithBoundary", dateReducer);
  }, [dateReducer]);
  useEffect(() => {
    if (projectData) {
      dateReducerDispatch({
        type: "RELOAD",
        projectData: projectData,
      });
    }
  }, [projectData]);

  useEffect(() => {
    const timer = showToast && setTimeout(() => setShowToast(null), 5000);
    return () => clearTimeout(timer);
  }, [showToast]);
  //hierarchy level
  useEffect(() => {
    if (hierarchyDefinition) {
      const sortHierarchy = (hierarchy) => {
        const boundaryMap = new Map();
        hierarchy.forEach((item) => {
          boundaryMap.set(item.boundaryType, item);
        });

        const sortedHierarchy = [];
        let currentType = null;

        while (sortedHierarchy.length < hierarchy.length) {
          for (let i = 0; i < hierarchy.length; i++) {
            if (hierarchy[i].parentBoundaryType === currentType) {
              sortedHierarchy.push(hierarchy[i]);
              currentType = hierarchy[i].boundaryType;
              break;
            }
          }
        }

        return sortedHierarchy;
      };

      const temp = sortHierarchy(hierarchyDefinition.boundaryHierarchy);
      // Keep the levels down to the lowest one. When that level is not one of them - MDMS can name
      // a level this hierarchy does not have - keep them all: the list is only meant to stop at the
      // lowest level, and filtering on a level that is missing left none at all and a dropdown with
      // nothing to pick.
      const lowestIndex = temp.findIndex((b) => b.boundaryType === lowestHierarchy);
      const sortedHierarchy = lowestIndex === -1 ? temp : temp.filter((boundary, index) => index <= lowestIndex);
      const sortedHierarchyWithLocale = sortedHierarchy.map((i) => {
        return {
          ...i,
          i18nKey: (BOUNDARY_HIERARCHY_TYPE + "_" + i?.boundaryType).toUpperCase(),
        };
      });
      setHierarchyTypeDataresult(sortedHierarchyWithLocale);
    }
    // lowestHierarchy decides where the list stops, and it comes from MDMS, which can answer after
    // the hierarchy definition. Without it here the levels were built once and never rebuilt.
  }, [hierarchyDefinition, lowestHierarchy]);

  useEffect(() => {
    if (state?.data) {
      setSelectedBoundaries(state?.data?.boundaries);
    } else if (historyState?.data) {
      setSelectedBoundaries(historyState?.data?.boundaries);
    } else {
      setSelectedBoundaries(campaignData?.boundaries);
    }
  }, [state?.data, historyState?.data, campaignData]);

  useEffect(() => {
    if (selectedLevel) {
      setFilteredBoundaries(selectedBoundaries?.filter((i) => i.type === selectedLevel?.boundaryType));
    }
  }, [selectedLevel]);

  const handleBoundaryChange = (data) => {
    let res = [];
    data.map((arg) => {
      res.push(arg[1]);
    });
    setTargetBoundary(res);
  };

  const selectBoundary = async () => {
    if (!targetBoundary || targetBoundary?.length === 0) {
      setShowToast({ isError: true, label: "SELECT_HIERARCHY_AND_BOUNDARY_ERROR" });
    }
    const temp = await Digit.Hooks.campaign.useProjectSearchWithBoundary({
      name: state?.name ? state.name : historyState?.name,
      tenantId: tenantId,
      boundaries: targetBoundary,
      referenceID: campaignNumber,
    });
    setProjectData(temp);
  };

  const onDeleteBoundary = (item, index) => {
    dateReducerDispatch({
      type: "DELETE_BOUNDARY",
      item: item,
    });
  };
  return (
    <>
      <Card className={"campaign-update-container"} style={{ marginTop: "1rem" }}>
        <HeaderComponent headingLevel={2} className="select-boundary-screen-heading">{t(I18N_KEYS.COMPONENTS.HCM_CAMPAIGN_DATES_CHANGE_BOUNDARY_HEADER)}</HeaderComponent>
        <div className={"search-field-container"}>
          <p className="field-description" style={{ marginTop: "0rem", marginBottom: "1rem" }}>
            {t(I18N_KEYS.COMPONENTS.HCM_CAMPAIGN_DATES_CHANGE_BOUNDARY_SUB_TEXT)}
          </p>
          <div className="label-field-grid">
            <LabelFieldPair className="update-date-labelField">
              <div className="update-label">
                <p>{t(I18N_KEYS.COMPONENTS.HCM_CAMPAIGN_SELECT_BOUNDARY_HIERARCHY_LEVEL)}</p>
                <span className="mandatory-date">*</span>
              </div>
              <div className="update-field">
                <Dropdown
                  style={{ width: "20rem" }}
                  variant={""}
                  t={t}
                  option={hierarchyTypeDataresult}
                  optionKey={"i18nKey"}
                  selected={selectedLevel}
                  select={(value) => {
                    setSelectedLevel(value);
                    setTargetBoundary([]);
                  }}
                />
              </div>
            </LabelFieldPair>
            <LabelFieldPair className="update-date-labelField" style={{ display: "grid", gridTemplateColumns: "1fr", alignItems: "start" }}>
              <div className="update-label">
                <p>{t(I18N_KEYS.COMPONENTS.HCM_CAMPAIGN_SELECT_BOUNDARY_DATA_LABEL)}</p>
                <span className="mandatory-date">*</span>
              </div>
              <div className="update-field">
                <MultiSelectDropdown
                  disablePortal={true}
                  props={{ className: "select-boundaries-target" }}
                  t={t}
                  options={filteredBoundaries || []}
                  optionsKey={"code"}
                  selected={targetBoundary || []}
                  onSelect={(value) => handleBoundaryChange(value)}
                />
              </div>
            </LabelFieldPair>
            <Button variation="primary" label={t(I18N_KEYS.COMPONENTS.CAMPAIGN_SELECT_BOUNDARY_BUTTON)} title={t(I18N_KEYS.COMPONENTS.CAMPAIGN_SELECT_BOUNDARY_BUTTON)} onClick={() => selectBoundary()} />
          </div>
        </div>
      </Card>
      {dateReducer?.length > 0 &&
        dateReducer?.map((item, index) => (
          <BoundaryWithDate
            project={item}
            usesDeliveryStrategies={usesDeliveryStrategies}
            dateReducerDispatch={dateReducerDispatch}
            canDelete={dateReducer?.length > 1}
            onDeleteCard={() => onDeleteBoundary(item, index)}
          />
        ))}
      {showToast && (
        <Toast
          type={showToast?.isError ? "error" : "success"}
          // error={showToast?.isError}
          label={t(showToast?.label)}
          isDleteBtn={"true"}
          onClose={() => setShowToast(false)}
        />
      )}
    </>
  );
};

export default DateWithBoundary;
