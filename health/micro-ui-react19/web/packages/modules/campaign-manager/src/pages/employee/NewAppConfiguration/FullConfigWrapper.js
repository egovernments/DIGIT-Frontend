import React, { useState, useEffect, useRef, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { useDispatch } from "react-redux";
import appConfigStore from "./redux/store";
import { getFieldMaster } from "./redux/fieldMasterSlice";
import AppConfigurationStore from "./AppConfigurationStore";
import { Loader, Button, Toast, Tag, Footer } from "@egovernments/digit-ui-components";
import { useTranslation } from "react-i18next";
import { checkValidationErrorsAndShowToast } from "./utils/configUtils";
import { SVG ,CustomSVG,Card} from "@egovernments/digit-ui-components";
import { FormErrorIllustration } from "@egovernments/digit-ui-svg-components";
import { ConversionPath, Earbuds } from "./svg/Flows";
import { deselectField } from "./redux/remoteConfigSlice";
// Parked: the "Default preview" tag is not wanted for now. Uncomment this and the three
// blocks marked "Default preview tag" below to bring it back.
// import { getStateGroups, isGroupNeutral } from "./helpers/previewStateHelpers";
// import ConsoleTooltip from "../../../components/ConsoleToolTip";
import { FlowFilled } from "../../../components/icons/FlowFilled";
import { FlowUnfilled } from "../../../components/icons/FlowUnfilled";
import AppHelpTutorial from "../../../components/AppHelpTutorial";
import { I18N_KEYS } from "../../../utils/i18nKeyConstants";
// activateOnKey lets the clickable <div role="button"> controls in this screen (menu items,
// flow/page tabs, preview arrows, field-type cards) be operated from the keyboard. It is the same
// helper the summary screens use, so the behaviour stays defined in one place.
import { srOnlyStyle, activateOnKey } from "../../../utils";

const mdmsContext = window.globalConfigs?.getConfig("MDMS_V2_CONTEXT_PATH") || "mdms-v2";

const FullConfigWrapper = ({ path, location: propsLocation }) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const searchParams = new URLSearchParams(location.search);
  const campaignNumber = searchParams.get("campaignNumber");
  const version = searchParams.get("version");
  const flowModule = searchParams.get("flow");
  // Names the page tabs below. Page ids are shared by every campaign type - `beneficiaryLocation`
  // belongs to six of them - so without the type in the code, renaming one type's tab renames it
  // for all of them.
  //
  // Carried on the link rather than read from the campaign, because the modules screen looked it
  // up already. The flow configuration cannot supply it: a base record holds the type in
  // `project`, but the copy taken for a campaign overwrites that field with the campaign number.
  const campaignProjectType = searchParams.get("projectType");
  // The code that names a flow. Flow names are shared across campaign types the same way page ids
  // are - householdOverview belongs to eleven of them - so the type is part of this code too.
  const flowNameCode = (flowName) =>
    Digit.Utils.locale.getTransformedLocale(`APP_CONFIG_FLOW_${campaignProjectType}_${flowName}`);
  const tenantId = searchParams.get("tenantId") || Digit?.ULBService?.getCurrentTenantId();
  const viewMode = searchParams.get("viewMode") === "true";

  const [selectedFlow, setSelectedFlow] = useState(null);
  const [selectedPageName, setSelectedPageName] = useState(null);
  const [currentPageRoles, setCurrentPageRoles] = useState([]);
  const [flowConfig, setFlowConfig] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);
  const [showToast, setShowToast] = useState(null);


  // Child panels raise errors through this hook (same contract as AppConfigurationWrapper); without
  // it, guards like "at least one button" would block silently on this screen.
  useEffect(() => {
    window.__appConfig_showToast = (toastData) => setShowToast(toastData);
    return () => {
      delete window.__appConfig_showToast;
    };
  }, []);
  
  const [activeSidePanel, setActiveSidePanel] = useState("flows"); // 'roles' or 'flows' or null - defaults to 'flows' to keep flow panel open
  const [isClosing, setIsClosing] = useState(false);
  const [currentPageType, setCurrentPageType] = useState(null);
  const [flowSearchQuery, setFlowSearchQuery] = useState("");
  const [collapsedCategories, setCollapsedCategories] = useState({});
  const [formElementSearch, setFormElementSearch] = useState("");
  const [fieldTypeMaster, setFieldTypeMaster] = useState(appConfigStore.getState().fieldTypeMaster?.byName);
  const [campaignLocalization, setCampaignLocalization] = useState(appConfigStore.getState().localization);
  // Default preview tag (parked)
  // const [remoteConfig, setRemoteConfig] = useState(appConfigStore.getState().remoteConfig);

  useEffect(() => {
    const mdmsCtx = window?.globalConfigs?.getConfig("MDMS_V1_CONTEXT_PATH") || "egov-mdms-service";
    appConfigStore.dispatch(
      getFieldMaster({ tenantId, moduleName: "HCM-ADMIN-CONSOLE", name: "FieldTypeMappingConfig", mdmsContext: mdmsCtx, limit: 10000 })
    );
    const unsubscribe = appConfigStore.subscribe(() => {
      setFieldTypeMaster(appConfigStore.getState().fieldTypeMaster?.byName);
      setCampaignLocalization(appConfigStore.getState().localization);
      // setRemoteConfig(appConfigStore.getState().remoteConfig);   // Default preview tag (parked)
    });
    return unsubscribe;
  }, [tenantId]);

  // Flow/category/page names must honour the campaign's own localization module (e.g. polio renames
  // "Redose" to "Revisit") — that data lives in appConfigStore's localization slice, not in i18next,
  // so translate from there first and only fall back to the global t.
  const campaignT = React.useCallback(
    (code) => {
      const locState = campaignLocalization?.data;
      if (Array.isArray(locState)) {
        const entry = locState.find((item) => item.code === code);
        const locale = campaignLocalization?.currentLocale || Digit?.SessionStorage?.get("locale");
        if (entry?.[locale]) return entry[locale];
      }
      return t(code);
    },
    [campaignLocalization, t]
  );

  const sidePanelRef = useRef(null);
  const sidebarRef = useRef(null);

  // Expose side panel controls to child components via window object
  useEffect(() => {
    window.__appConfig_closeSidePanel = () => {
      setIsClosing(true);
      setTimeout(() => {
        setActiveSidePanel(null);
        setIsClosing(false);
      }, 300);
    };
    window.__appConfig_openSidePanel = (panel = "flows") => {
      setActiveSidePanel(panel);
    };
    return () => {
      delete window.__appConfig_closeSidePanel;
      delete window.__appConfig_openSidePanel;
    };
  }, []);

  const handleCloseSidePanel = () => {
    setIsClosing(true);
    setTimeout(() => {
      setActiveSidePanel(null);
      setIsClosing(false);
    }, 300); // Match animation duration
  };

  const handleToggleSidePanel = (panel) => {
    if (activeSidePanel === panel) {
      handleCloseSidePanel();
    } else {
      if (activeSidePanel !== null) {
        // If switching between panels, close the current one first
        setIsClosing(true);
        setTimeout(() => {
          setIsClosing(false);
          setActiveSidePanel(panel);
        }, 300);
      } else {
        setActiveSidePanel(panel);
      }
    }
  };

  // Fetch flow configuration from MDMS
  useEffect(() => {
    const fetchFlowConfig = async () => {
      try {
        setIsLoading(true);
        const response = await Digit.CustomService.getResponse({
          url: `/${mdmsContext}/v2/_search`,
          body: {
            MdmsCriteria: {
              tenantId: tenantId,
              schemaCode: "HCM-ADMIN-CONSOLE.AppFlowConfig",
              filters: {
                project: campaignNumber,
                name: flowModule,
              },
              limit: 1000,
              isActive: true,
            },
          },
          // Digit.CustomService caches by default, keyed on the url and body, and it stores an
          // empty result as readily as a full one. Left on, the first empty answer is replayed
          // from memory for the rest of the session, so the screen keeps reporting a missing
          // configuration after the record exists and nothing short of a browser reload reaches
          // the server again. AppConfigInitializer turns the cache off for the same reason.
          useCache: false,
        });

        if (response?.mdms && response.mdms.length > 0) {
          const configData = response.mdms[0].data;
          setFlowConfig(configData);

          // Set initial flow and page
          if (configData.flows && configData.flows.length > 0) {
            const firstFlow = configData.flows[0];
            setSelectedFlow(firstFlow.id);
            setSelectedPageName(firstFlow.indexRoute || firstFlow.pages?.[0]?.name);
          }
        } else {
          setError(t(I18N_KEYS.APP_CONFIGURATION.APP_CONFIG_NO_FLOW_CONFIG_FOUND));
        }
      } catch (err) {
        console.error("Error fetching flow config:", err);
        setError(t(I18N_KEYS.APP_CONFIGURATION.APP_CONFIG_FAILED_TO_FETCH_FLOW_CONFIG));
      } finally {
        setIsLoading(false);
      }
    };

    fetchFlowConfig();
    // flowModule and tenantId are part of the search above; without them here, switching module
    // without remounting kept showing whichever one was loaded first.
  }, [campaignNumber, flowModule, tenantId]);

  // Update currentPageRoles when page changes
  useEffect(() => {
    if (!flowConfig) return;

    const flow = flowConfig.flows?.find((f) => f.id === selectedFlow);
    const page = flow?.pages?.find((p) => p.name === selectedPageName);

    // Use page roles if available, otherwise fall back to flow roles
    setCurrentPageRoles(page?.roles || flow?.roles || []);
  }, [flowConfig, selectedFlow, selectedPageName]);

  // Monitor pageType from AppConfiguration via window object
  useEffect(() => {
    const checkPageType = () => {
      if (window.__appConfig_pageType) {
        setCurrentPageType(window.__appConfig_pageType);
      }
    };

    // Check immediately
    checkPageType();

    // Set up interval to check for updates
    const interval = setInterval(checkPageType, 100);

    return () => clearInterval(interval);
  }, [selectedPageName]);

  const handleFlowClick = async (flow) => {
    if (!viewMode) {
      // Check for validation errors before switching
      if (checkValidationErrorsAndShowToast(setShowToast, t)) {
        return;
      }

      // Call MDMS update for current screen before switching
      if (window.__appConfig_onNext && typeof window.__appConfig_onNext === "function") {
        await window.__appConfig_onNext();
      }
    }

    // Reset selected field when switching flows
    dispatch(deselectField());

    setSelectedFlow(flow.id);
    // Set index route or first page as default when flow is clicked
    const defaultPage = flow.indexRoute || (flow.pages && flow.pages.length > 0 ? flow.pages[0].name : null);
    if (defaultPage) {
      setSelectedPageName(defaultPage);
    }
  };

  const handlePageClick = async (page) => {
    if (!viewMode) {
      // Check for validation errors before switching
      if (checkValidationErrorsAndShowToast(setShowToast, t)) {
        return;
      }

      // Call MDMS update for current screen before switching page
      if (window.__appConfig_onNext && typeof window.__appConfig_onNext === "function") {
        await window.__appConfig_onNext();
      }
    }

    // Reset selected field when switching pages
    dispatch(deselectField());

    setSelectedPageName(page.name);
  };

  const saveToAppConfig = async () => {
    // Check for validation errors before saving
    if (checkValidationErrorsAndShowToast(setShowToast, t)) {
      return;
    }

    // Call MDMS update for current screen before navigating
    if (window.__appConfig_onNext && typeof window.__appConfig_onNext === "function") {
      await window.__appConfig_onNext();
    }

    // Navigate to the save loader screen
    navigate(
      `/${window?.contextPath}/employee/campaign/app-config-save?campaignNumber=${campaignNumber}&flow=${flowModule}&tenantId=${tenantId}`
    );
  };

  const toggleCategory = (category) => {
    setCollapsedCategories((prev) => ({
      ...prev,
      [category]: !prev[category],
    }));
  };

  // Initialize collapsed state: only the first category expanded
  useEffect(() => {
    if (!flowConfig?.flows) return;

    const sorted = flowConfig.flows.slice().sort((a, b) => (a?.order ?? Infinity) - (b?.order ?? Infinity));
    const seen = new Set();
    const cats = [];
    sorted.forEach((flow) => {
      const cat = flow.category || "UNCATEGORIZED";
      if (!seen.has(cat)) {
        seen.add(cat);
        cats.push(cat);
      }
    });

    const collapsed = {};
    cats.forEach((cat, i) => {
      if (i > 0) collapsed[cat] = true;
    });
    setCollapsedCategories(collapsed);
  }, [flowConfig]);

  const groupedFlows = useMemo(() => {
    if (!flowConfig?.flows) return [];

    const sorted = flowConfig.flows.slice().sort((a, b) => {
      const orderA = a?.order ?? Number.MAX_SAFE_INTEGER;
      const orderB = b?.order ?? Number.MAX_SAFE_INTEGER;
      return orderA - orderB;
    });

    const query = flowSearchQuery.trim().toLowerCase();
    const filtered = query
      ? sorted.filter((flow) => {
          const flowLabel = campaignT(flowNameCode(flow.name));
          return flowLabel.toLowerCase().includes(query);
        })
      : sorted;

    const categoryOrder = [];
    const categoryMap = {};

    filtered.forEach((flow) => {
      const cat = flow.category || "UNCATEGORIZED";
      if (!categoryMap[cat]) {
        categoryMap[cat] = [];
        categoryOrder.push(cat);
      }
      categoryMap[cat].push(flow);
    });

    return categoryOrder.map((cat) => ({
      category: cat,
      flows: categoryMap[cat],
    }));
  }, [flowConfig, flowSearchQuery, campaignT, campaignProjectType]);

  // Show loader while fetching data
  // The loading and error states carry the same landmark and heading as the loaded one. Without
  // them a slow or failed load leaves a screen reader with no main region and no heading to
  // navigate to, and the page fails axe landmark-one-main / page-has-heading-one while it waits.
  if (isLoading) {
    return (
      <main style={{ display: "contents" }}>
        <h1 style={srOnlyStyle}>{t(I18N_KEYS.PAGES.APP_CONFIGURATION)}</h1>
        <div className="full-config-wrapper__loader-container">
          <Loader />
        </div>
      </main>
    );
  }

  // Show error message if fetch failed
  if (error || !flowConfig) {
    return (
      <main style={{ display: "contents" }}>
        <h1 style={srOnlyStyle}>{t(I18N_KEYS.PAGES.APP_CONFIGURATION)}</h1>
        <Card className="full-config-wrapper__error-container">
          <div className="full-config-wrapper__error-illustration" aria-hidden="true">
            <FormErrorIllustration />
          </div>
          <h2 className="full-config-wrapper__error-heading">{t(I18N_KEYS.APP_CONFIGURATION.APP_CONFIG_MODULE_LOAD_FAILED_HEADING)}</h2>
          <p className="full-config-wrapper__error-description">{t(I18N_KEYS.APP_CONFIGURATION.APP_CONFIG_MODULE_LOAD_FAILED_DESCRIPTION)}</p>
          {/* Try again goes to the initializer instead of refetching here, because this screen
              usually means the AppFlowConfig record is missing and the initializer creates it. */}
          <div className="full-config-wrapper__error-actions">
            <Button
              variation="secondary"
              icon="ArrowBack"
              label={t(I18N_KEYS.APP_CONFIGURATION.BACK_TO_MODULES)}
              title={t(I18N_KEYS.APP_CONFIGURATION.BACK_TO_MODULES)}
              size="large"
              onClick={() =>
                navigate(
                  `/${window?.contextPath}/employee/campaign/new-app-modules?campaignNumber=${campaignNumber}&tenantId=${tenantId}${
                    viewMode ? "&viewMode=true" : ""
                  }`
                )
              }
            />
            <Button
              variation="primary"
              icon="Refresh"
              label={t(I18N_KEYS.APP_CONFIGURATION.APP_CONFIG_RETRY)}
              title={t(I18N_KEYS.APP_CONFIGURATION.APP_CONFIG_RETRY)}
              size="large"
              onClick={() =>
                navigate(
                  `/${window?.contextPath}/employee/campaign/app-config-init?campaignNumber=${campaignNumber}&flow=${flowModule}&version=${version}&tenantId=${tenantId}${
                    campaignProjectType ? `&projectType=${encodeURIComponent(campaignProjectType)}` : ""
                  }${viewMode ? "&viewMode=true" : ""}`
                )
              }
              textStyles={{color:"#FFFFFF"}}
            />
          </div>
        </Card>
      </main>
    );
  }

  const activeFlow = flowConfig.flows?.find((flow) => flow.id === selectedFlow);

  // Default preview tag (parked): true while any group is still showing its stand-in
  // const showsDefaultPreview = getStateGroups(remoteConfig?.currentData).some((group) =>
  //   isGroupNeutral(group, remoteConfig?.selectedPreviewStates)
  // );

  // Get current page's route information
  const currentPage = activeFlow?.pages?.find((p) => p.name === selectedPageName);
  const nextRoute = currentPage?.nextRoute || null;
  const previousRoute = currentPage?.previousRoute || null;

  return (
    // The core employee layout renders no <main>, so this screen declares its own. display: contents
    // keeps the wrapper out of the layout (header bar + container stay direct flex children of the
    // parent) while still exposing a main landmark (axe: landmark-one-main, region).
    <main className="full-config-wrapper__main" style={{ display: "contents" }}>
      {/* Header Bar with Back Button and Flow Name */}
      <div className="full-config-wrapper__header-bar">
        <Button
          variation="secondary"
          icon="ArrowBack"
          label={t(I18N_KEYS.APP_CONFIGURATION.BACK_TO_MODULES)}
          title={t(I18N_KEYS.APP_CONFIGURATION.BACK_TO_MODULES)}
          className="full-config-wrapper__back-button"
          onClick={() => {
            navigate(`/${window?.contextPath}/employee/campaign/new-app-modules?campaignNumber=${campaignNumber}&tenantId=${tenantId}${viewMode ? "&viewMode=true" : ""}`);
          }}
          size={"medium"}
        />
        {/* h1 so the page exposes a main heading to assistive tech; health CSS resets heading sizes,
            so the visual styling still comes from the class */}
        <h1 className="full-config-wrapper__flow-name-header" style={{ margin: 0 }}>
          {campaignT(Digit.Utils.locale.getTransformedLocale(`APP_CONFIG_FLOW_${flowModule}`))}
          <span style={{fontSize: "0.75rem", marginTop: "0.375rem"}}> ({`${t(I18N_KEYS.APP_CONFIGURATION.APPCONFIG_VERSION)} ${version}`})</span>
        </h1>
        <AppHelpTutorial appPath={path} location={propsLocation} buttonLabel="CAMP_HELP_TEXT" />
      </div>
      <div
        className={`full-config-wrapper__container ${activeSidePanel && !isClosing ? "full-config-wrapper__container--panel-open" : ""}`}
      >
        {/* Left Sidebar - Menu Items */}
        <div ref={sidebarRef} className="full-config-wrapper__left-sidebar">
          <div
            className={`full-config-wrapper__sidebar-menu-item ${
              activeSidePanel === "flows" ? "full-config-wrapper__sidebar-menu-item--active" : ""
            }`}
            role="button"
            tabIndex={0}
            aria-pressed={activeSidePanel === "flows"}
            onClick={() => handleToggleSidePanel("flows")}
            onKeyDown={activateOnKey}
          >
            {/* <Earbuds fill="#0B4B66" /> */}
            {activeSidePanel === "flows" ? <FlowFilled/> : <FlowUnfilled/>}
            <span>{t(I18N_KEYS.APP_CONFIGURATION.APP_CONFIG_FLOWS)}</span>
          </div>
          <div
            className={`full-config-wrapper__sidebar-menu-item ${currentPageType === "template" || viewMode ? "roles-disabled" : ""} ${
              activeSidePanel === "formelements" ? "full-config-wrapper__sidebar-menu-item--active" : ""
            }`}
            role="button"
            tabIndex={currentPageType === "template" || viewMode ? -1 : 0}
            aria-pressed={activeSidePanel === "formelements"}
            aria-disabled={currentPageType === "template" || viewMode}
            onClick={() => {
              if (currentPageType === "template" || viewMode) return;
              handleToggleSidePanel("formelements");
            }}
            onKeyDown={activateOnKey}
          >
            {activeSidePanel === "formelements" ? <CustomSVG.VariableAddFilled fill={"#0B4B66"} width={"24px"} height={"24px"} /> : <CustomSVG.VariableAdd fill={currentPageType === "template" || viewMode ? "#C5C5C5" : "#0B4B66"} width={"24px"} height={"24px"}/>}
            <span>{t(I18N_KEYS.APP_CONFIGURATION.APP_CONFIG_FORMELEMENTS)}</span>
          </div>
          <div
            className={`full-config-wrapper__sidebar-menu-item roles-disabled ${
              activeSidePanel === "roles" ? "full-config-wrapper__sidebar-menu-item--active" : ""
            }`}
            role="button"
            aria-disabled="true"
          >
            {activeSidePanel === "roles" ? <SVG.Person fill="#C5C5C5" /> : <SVG.PersonOutline fill="#C5C5C5" />}

            <span>{t(I18N_KEYS.APP_CONFIGURATION.APP_CONFIG_ROLES)}</span>
          </div>
        </div>

        {/* Slide-out Panel for Roles */}
        {activeSidePanel === "roles" && (
          <div
            ref={sidePanelRef}
            className={`full-config-wrapper__side-panel-wrapper ${
              activeSidePanel === "roles" && !isClosing ? "full-config-wrapper__side-panel-wrapper--open" : ""
            }`}
          >
            <div
              className={`full-config-wrapper__side-panel-slide ${
                isClosing ? "full-config-wrapper__side-panel-slide--slide-out" : "full-config-wrapper__side-panel-slide--slide-in"
              }`}
            >
              <div className="full-config-wrapper__slide-panel-header">
                <div className="full-config-wrapper__slide-panel-title disabled">{t(I18N_KEYS.APP_CONFIGURATION.APP_CONFIG_ROLES)}</div>
                <button
                  type="button"
                  className="full-config-wrapper__close-button"
                  onClick={handleCloseSidePanel}
                  aria-label={t(I18N_KEYS.APP_CONFIGURATION.APP_CONFIG_CLOSE_PANEL)}
                >
                  <SVG.Close fill="#787878" aria-hidden="true" />
                </button>
              </div>
              <div className="full-config-wrapper__slide-panel-items-wrapper">
                {currentPageRoles.length > 0 ? (
                  currentPageRoles.map((role, index) => (
                    <div key={index} className="full-config-wrapper__role-item">
                      {t(role)}
                    </div>
                  ))
                ) : (
                  <div className="full-config-wrapper__no-roles">{t(I18N_KEYS.APP_CONFIGURATION.APP_CONFIG_NO_ROLES_ASSIGNED)}</div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Slide-out Panel for Flows */}
        {activeSidePanel === "flows" && (
          <div
            ref={sidePanelRef}
            className={`full-config-wrapper__side-panel-wrapper ${
              activeSidePanel === "flows" && !isClosing ? "full-config-wrapper__side-panel-wrapper--open" : ""
            }`}
          >
            <div
              className={`full-config-wrapper__side-panel-slide ${
                isClosing ? "full-config-wrapper__side-panel-slide--slide-out" : "full-config-wrapper__side-panel-slide--slide-in"
              }`}
            >
              <div className="full-config-wrapper__slide-panel-header">
                <div className="full-config-wrapper__slide-panel-title">{t(I18N_KEYS.APP_CONFIGURATION.APP_CONFIG_FLOWS)}</div>
                <button
                  type="button"
                  className="full-config-wrapper__close-button"
                  onClick={handleCloseSidePanel}
                  aria-label={t(I18N_KEYS.APP_CONFIGURATION.APP_CONFIG_CLOSE_PANEL)}
                >
                  <SVG.Close fill="#787878" aria-hidden="true" />
                </button>
              </div>
              <div className="full-config-wrapper__slide-panel-items-wrapper">
                <div className="full-config-wrapper__flow-search">
                  <div className="full-config-wrapper__flow-search-container">
                    <SVG.Search fill="#787878" />
                    <input
                      type="search"
                      className="full-config-wrapper__flow-search-input"
                      aria-label={t(I18N_KEYS.COMPONENTS.SEARCH_FLOW)}
                      placeholder={t(I18N_KEYS.COMPONENTS.SEARCH_FLOW)}
                      value={flowSearchQuery}
                      onChange={(e) => setFlowSearchQuery(e.target.value)}
                    />
                  </div>
                </div>
                {groupedFlows.map((group) => {
                  const isExpanded = flowSearchQuery ? true : !collapsedCategories[group.category];

                  // Flows without a category in config have no group to name — render them flat
                  if (group.category === "UNCATEGORIZED" && !flowSearchQuery) {
                    return (
                      <div key={group.category} className="full-config-wrapper__category-group">
                        {group.flows.map((flow) => (
                          <div
                            key={flow.id}
                            className={`full-config-wrapper__flow-item ${
                              selectedFlow === flow.id ? "full-config-wrapper__flow-item--active" : "full-config-wrapper__flow-item--inactive"
                            }`}
                            role="button"
                            tabIndex={0}
                            aria-pressed={selectedFlow === flow.id}
                            onClick={() => handleFlowClick(flow)}
                            onKeyDown={activateOnKey}
                          >
                            {campaignT(flowNameCode(flow.name))}
                          </div>
                        ))}
                      </div>
                    );
                  }

                  // Every real category renders with its collapsible header so single-flow
                  // categories (e.g. Revisit) still appear as their own group
                  return (
                    <div key={group.category} className="full-config-wrapper__category-group">
                      <div
                        className="full-config-wrapper__category-header"
                        role="button"
                        tabIndex={0}
                        aria-expanded={isExpanded}
                        onClick={() => !flowSearchQuery && toggleCategory(group.category)}
                        onKeyDown={activateOnKey}
                      >
                        <span className="full-config-wrapper__category-title">
                          {campaignT(Digit.Utils.locale.getTransformedLocale(`APP_CONFIG_CATEGORY_${group.category}`))}
                        </span>
                        <span
                          className={`full-config-wrapper__category-chevron ${
                            !isExpanded ? "full-config-wrapper__category-chevron--collapsed" : ""
                          }`}
                        >
                          <SVG.ArrowDropDown fill="#0B4B66" width="20" height="20" />
                        </span>
                      </div>
                      {isExpanded && (
                        <div className="full-config-wrapper__category-flows">
                          {group.flows.map((flow) => (
                            <div
                              key={flow.id}
                              className={`full-config-wrapper__flow-item ${
                                selectedFlow === flow.id ? "full-config-wrapper__flow-item--active" : "full-config-wrapper__flow-item--inactive"
                              }`}
                              role="button"
                              tabIndex={0}
                              aria-pressed={selectedFlow === flow.id}
                              onClick={() => handleFlowClick(flow)}
                              onKeyDown={activateOnKey}
                            >
                              {campaignT(flowNameCode(flow.name))}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* Slide-out Panel for FormElements */}
        {activeSidePanel === "formelements" && (
          <div
            ref={sidePanelRef}
            className={`full-config-wrapper__side-panel-wrapper ${
              activeSidePanel === "formelements" && !isClosing ? "full-config-wrapper__side-panel-wrapper--open" : ""
            }`}
          >
            <div
              className={`full-config-wrapper__side-panel-slide ${
                isClosing ? "full-config-wrapper__side-panel-slide--slide-out" : "full-config-wrapper__side-panel-slide--slide-in"
              }`}
            >
              <div className="full-config-wrapper__slide-panel-header">
                <div className="full-config-wrapper__slide-panel-title">{t(I18N_KEYS.APP_CONFIGURATION.APP_CONFIG_FORMELEMENTS)}</div>
                <button
                  type="button"
                  className="full-config-wrapper__close-button"
                  onClick={handleCloseSidePanel}
                  aria-label={t(I18N_KEYS.APP_CONFIGURATION.APP_CONFIG_CLOSE_PANEL)}
                >
                  <SVG.Close fill="#787878" aria-hidden="true" />
                </button>
              </div>
              <div className="full-config-wrapper__slide-panel-items-wrapper">
                {/* Search box */}
                <div className="form-elements__search-wrapper">
                  <div className="form-elements__search-input-container">
                    <SVG.Search fill="#787878" />
                    <input
                      type="search"
                      className="form-elements__search-input"
                      aria-label={t(I18N_KEYS.APP_CONFIGURATION.APP_CONFIG_SEARCH_FORM_FIELDS)}
                      placeholder={t(I18N_KEYS.APP_CONFIGURATION.APP_CONFIG_SEARCH_FORM_FIELDS)}
                      value={formElementSearch}
                      onChange={(e) => setFormElementSearch(e.target.value)}
                    />
                  </div>
                </div>
                {/* Field type groups from master data */}
                {(() => {
                  const FIELD_TYPE_ICON_MAP = {
                    // Basic
                    checkbox: "CheckboxSVG",
                    date: "DateRange",
                    dob: "Event",
                    dropdown: "EventList",
                    mobileNumber: "Call",
                    number: "Numeric123",
                    numeric: "Numeric123",
                    radio: "RadioButtonChecked",
                    text: "FontDownload",
                    textarea: "TextAd",
                    multiSelectDropdown: "FactCheckOutline", 
                    // Advanced
                    idPopulator: "Badge",
                    latLng: "LocateIcon",
                    locality: "LocationCity",
                    qrScanner: "QrCode",
                    selectionCard: "GridView",
                    referralCycle: "AutoRenew",
                    scanner: "QrCodeScanner",
                    select: "GridView",
                  };

                  // Same filter as the "Add Field" popup in AppConfigurationWrapper
                  const allItems = (fieldTypeMaster?.fieldTypeMappingConfig || []).filter((item) => {
                    if (item?.metadata?.type === "dynamic") return false;
                    if (currentPageType === "object" && item?.metadata?.type === "template") return false;
                    return true;
                  });
                  const searchLower = formElementSearch.toLowerCase();
                  const filtered = formElementSearch
                    ? allItems.filter(
                        (item) =>
                          item.type?.toLowerCase().includes(searchLower) ||
                          t(`${item.category}.${item.type}`)?.toLowerCase().includes(searchLower)
                      )
                    : allItems;
                  const categoryOrder = ["basic", "advanced"];
                  const categories = [...new Set(filtered.map((item) => item.category))].sort((a, b) => {
                    const oa = categoryOrder.indexOf(a);
                    const ob = categoryOrder.indexOf(b);
                    return (oa === -1 ? 999 : oa) - (ob === -1 ? 999 : ob);
                  });
                  const groups = categories
                    .map((cat) => ({
                      code: cat,
                      name:
                        cat === "basic"
                          ? t(I18N_KEYS.APP_CONFIGURATION.FIELD_CATEGORY_BASIC)
                          : cat === "advanced"
                          ? t(I18N_KEYS.APP_CONFIGURATION.FIELD_CATEGORY_ADVANCED)
                          : t(cat),
                      options: filtered.filter((item) => item.category === cat),
                    }))
                    .filter((g) => g.options.length > 0);

                  if (groups.length === 0) {
                    return (
                      <div className="form-elements__no-results">
                        {t(I18N_KEYS.COMPONENTS.NO_RESULTS_FOUND)}
                      </div>
                    );
                  }

                  return groups.map((group) => (
                    <div key={group.code} className="form-elements__category-section">
                      <div className="form-elements__category-title app-config-group-heading">
                        {group.name}
                      </div>
                      <div className="form-elements__items-grid">
                        {group.options.map((item) => {
                          const iconName = FIELD_TYPE_ICON_MAP[item.type];
                          const IconComponent = iconName ? (SVG[iconName] || CustomSVG[iconName]) : null;
                          return (
                            <div
                              key={item.type}
                              className="form-elements__type-card"
                              role="button"
                              tabIndex={0}
                              onClick={() => window.__appConfig_openAddFieldPopup?.(item)}
                              onKeyDown={activateOnKey}
                            >
                              <div className="form-elements__type-card-icon">
                                {IconComponent ? (
                                  <IconComponent fill="#0B4B66" width={"24px"} height={"24px"} />
                                ) : (
                                  <span className="form-elements__type-card-fallback">
                                    {item.type?.[0]?.toUpperCase() || "?"}
                                  </span>
                                )}
                              </div>
                              <span className="form-elements__type-card-label">
                                {t(`${item.category}.${item.type}`)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                      <hr style={{border: "1px solid #DBE7EC",width:"100%",marginBottom:"1rem"}}></hr>
                    </div>
                  ));
                })()}
              </div>
            </div>
          </div>
        )}

        {/* Center Content - Page Tabs and Preview */}
        <div className="full-config-wrapper__center-content">
          {/* Page Tabs */}
          <div className={`full-config-wrapper__page-tabs-${activeSidePanel === "flows" || activeSidePanel === "roles" || activeSidePanel === "formelements" ? "opened" : "closed"}`}>
            {activeFlow?.pages?.map((page, index) => (
              <div
                key={index}
                className={`full-config-wrapper__page-tab ${selectedPageName === page.name ? "full-config-wrapper__page-tab--active" : ""}`}
                role="button"
                tabIndex={0}
                aria-pressed={selectedPageName === page.name}
                onClick={() => handlePageClick(page)}
                onKeyDown={activateOnKey}
              >
                {campaignT(Digit.Utils.locale.getTransformedLocale(`APP_CONFIG_PAGE_${campaignProjectType}_${page.name}`))}
              </div>
            ))}
          </div>

          {/* Preview Area with Navigation Arrows */}
          <div className={`full-config-wrapper__preview-area ${activeSidePanel === "flows" || activeSidePanel === "roles" || activeSidePanel === "formelements" ? "opened" : ""}`}>
            {/* Flow Tag */}
            <div className="full-config-wrapper__flow-tag">
              {/* <ConversionPath fill="#0057BD" /> */}
              <FlowUnfilled fill="#0057BD" />
              <span>{campaignT(flowNameCode(activeFlow?.name))}</span>
            </div>

            {/* Default preview tag (parked - not wanted for now).
                A small chip under the flow tag, shown while a group is still standing in,
                with the explanation on its tooltip. To bring it back, restore this markup
                and the three blocks marked "Default preview tag" above.

                {showsDefaultPreview && (
                  <div className="full-config-wrapper__default-preview-tag">
                    <span>{t(I18N_KEYS.APP_CONFIGURATION.APP_CONFIG_DEFAULT_PREVIEW)}</span>
                    <ConsoleTooltip
                      iconFill={"#505A5F"}
                      style={{ marginLeft: "0rem", top: "0rem" }}
                      className="app-config-tooltip"
                      toolTipContent={t(I18N_KEYS.APP_CONFIGURATION.APP_CONFIG_DEFAULT_PREVIEW_NOTE)}
                      align="left"
                    />
                  </div>
                )}
            */}

            {/* Left Arrow */}
            <div
              className={`full-config-wrapper__nav-arrow ${
                !previousRoute ? "full-config-wrapper__nav-arrow--disabled" : "full-config-wrapper__nav-arrow--enabled"
              }`}
              role="button"
              tabIndex={previousRoute ? 0 : -1}
              aria-label={t(I18N_KEYS.APP_CONFIGURATION.APP_CONFIG_PREVIOUS_PAGE)}
              aria-disabled={!previousRoute}
              onKeyDown={activateOnKey}
              onClick={() => {
                if (previousRoute) {
                  // Reset selected field when navigating backwards
                  dispatch(deselectField());
                  setSelectedPageName(previousRoute);
                }
              }}
            >
              <SVG.ArrowBack aria-hidden="true" />
            </div>

            {/* App Preview with Page Type Tag */}
            <div className="full-config-wrapper__preview-with-tag">
              {/* Page Type Tag */}
              {/* commenting the tag component in app preview screen */}
              {/* {currentPageType && (
                <Tag
                  label={
                    <span style={{ display: "flex", gap: "4px" }}>
                      <span>{currentPageType === "template" ? t(I18N_KEYS.APP_CONFIGURATION.TEMPLATE_SCREEN) : t(I18N_KEYS.APP_CONFIGURATION.FORM_SCREEN)}</span>
                      <span
                        style={
                          currentPageType === "template"
                            ? {
                                fontWeight: 400,
                              }
                            : {
                                fontWeight: 400,
                              }
                        }
                      >
                        {currentPageType === "template" ? t(I18N_KEYS.APP_CONFIGURATION.PARTIALLY_CONFIGURABLE_PARENTHESES) : t(I18N_KEYS.APP_CONFIGURATION.FULLY_CONFIGURABLE_PARENTHESES)}
                      </span>
                    </span>
                  }
                  showIcon={true}
                  type={currentPageType === "template" ? "warning" : "default"}
                  stroke={false}
                  iconColor={currentPageType === "template" ? "#8A4E09" : ""}
                  icon={"DataSet"}
                  labelStyle={
                    currentPageType === "template"
                      ? {
                          color: "#8A4E09",
                          fontFamily: "Roboto",
                          fontWeight: 600,
                          fontStyle: "SemiBold",
                          fontSize: "12px",
                          textAlign: "right",
                        }
                      : {
                          color: "#0057BD",
                          fontFamily: "Roboto",
                          fontWeight: 600,
                          fontStyle: "SemiBold",
                          fontSize: "12px",
                          textAlign: "right",
                        }
                  }
                  style={
                    currentPageType === "template"
                      ? { backgroundColor: "#FFF7D6", borderRadius: "6px", top: "6px", position: "absolute" }
                      : { backgroundColor: "#DEEFFF", borderRadius: "6px", top: "6px", position: "absolute" }
                  }
                />
              )}
 */}
              <AppConfigurationStore
                flow={selectedFlow}
                flowName={activeFlow?.name}
                pageName={selectedPageName}
                campaignNumber={flowConfig?.project}
                onPageChange={setSelectedPageName}
                nextRoute={nextRoute}
                previousRoute={previousRoute}
                viewMode={viewMode}
              />
            </div>

            {/* Right Arrow */}
            <div
              className={`full-config-wrapper__nav-arrow ${
                !nextRoute ? "full-config-wrapper__nav-arrow--disabled" : "full-config-wrapper__nav-arrow--enabled"
              }`}
              role="button"
              tabIndex={nextRoute ? 0 : -1}
              aria-label={t(I18N_KEYS.APP_CONFIGURATION.APP_CONFIG_NEXT_PAGE)}
              aria-disabled={!nextRoute}
              onKeyDown={activateOnKey}
              onClick={async () => {
                if (nextRoute) {
                  if (!viewMode) {
                    // Check for validation errors before navigating
                    if (checkValidationErrorsAndShowToast(setShowToast, t)) {
                      return;
                    }

                    // Call MDMS update if available
                    if (window.__appConfig_onNext && typeof window.__appConfig_onNext === "function") {
                      await window.__appConfig_onNext();
                    }
                  }

                  // Reset selected field when navigating forward
                  dispatch(deselectField());

                  // Navigate to next page
                  setSelectedPageName(nextRoute);
                }
              }}
            >
              <SVG.ArrowForward aria-hidden="true" />
            </div>
          </div>
        </div>

        {/* Bottom Navigation */}
        <Footer
          actionFields={[
            // viewMode ? (
            //   <Button
            //     variation="primary"
            //     icon="ArrowBack"
            //     label={t(I18N_KEYS.APP_CONFIGURATION.BACK_TO_MODULES)}
            //     title={t(I18N_KEYS.APP_CONFIGURATION.BACK_TO_MODULES)}
            //     onClick={() => {
            //       navigate(`/${window?.contextPath}/employee/campaign/new-app-modules?campaignNumber=${campaignNumber}&tenantId=${tenantId}&viewMode=true`);
            //     }}
            //   />
            // ) 
            // :
            //  (
            <Button
                variation="primary"
                label={t(I18N_KEYS.APP_CONFIGURATION.PROCEED_TO_PREVIEW)}
                title={t(I18N_KEYS.APP_CONFIGURATION.PROCEED_TO_PREVIEW)}
                icon="CheckCircle"
                isSuffix={false}
                isDisabled={viewMode ? true : false}
                onClick={() => {
                  saveToAppConfig();
                }}
              />
            // ),
          ]}
          setactionFieldsToRight={true}
        />
      </div>
      {/* Toast Notification — outside the container: its overflow-hidden scroll areas
          (center-content/preview-area) clip fixed descendants, cutting the message off
          at the canvas edge when rendered inside */}
      {showToast && (
        <Toast type={showToast?.key === "error" ? "error" : "success"} label={t(showToast?.label)} onClose={() => setShowToast(null)} />
      )}
    </main>
  );
};

export default FullConfigWrapper;
