import { useMemo, useState } from "react";
import { Card, HeaderComponent, Loader, SVG, Button, Footer, PopUp, Switch, Toast } from "@egovernments/digit-ui-components";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { CONSOLE_MDMS_MODULENAME } from "../../../Module";
import EqualHeightWrapper from "../../../components/CreateCampaignComponents/WrapperModuleCard";
import { I18N_KEYS } from "../../../utils/i18nKeyConstants";
import { srOnlyStyle } from "../../../utils";
import { getCampaignDeliveryMethods, getDeliveryMethods } from "../../../utils/deliveryMethods";

const mdmsContext = window.globalConfigs?.getConfig("MDMS_V2_CONTEXT_PATH") || "mdms-v2";

// What the field app can record for a module, in the order the analytics popup lists them. Each
// code is an entry of the module's `data.analytics.track`. Only these are offered here: anything
// else already in that list is left exactly as it is when the popup saves.
const ANALYTICS_TRACK_OPTIONS = [
  {
    code: "SCREENS",
    label: I18N_KEYS.CAMPAIGN_CREATE.APP_ANALYTICS_TRACK_SCREENS,
    description: I18N_KEYS.CAMPAIGN_CREATE.APP_ANALYTICS_TRACK_SCREENS_DESCRIPTION,
  },
  {
    code: "NAVIGATION",
    label: I18N_KEYS.CAMPAIGN_CREATE.APP_ANALYTICS_TRACK_NAVIGATION,
    description: I18N_KEYS.CAMPAIGN_CREATE.APP_ANALYTICS_TRACK_NAVIGATION_DESCRIPTION,
  },
  {
    code: "BACK_NAVIGATION",
    label: I18N_KEYS.CAMPAIGN_CREATE.APP_ANALYTICS_TRACK_BACK_NAVIGATION,
    description: I18N_KEYS.CAMPAIGN_CREATE.APP_ANALYTICS_TRACK_BACK_NAVIGATION_DESCRIPTION,
  },
  {
    code: "TIME_ON_SCREEN",
    label: I18N_KEYS.CAMPAIGN_CREATE.APP_ANALYTICS_TRACK_TIME_ON_SCREEN,
    description: I18N_KEYS.CAMPAIGN_CREATE.APP_ANALYTICS_TRACK_TIME_ON_SCREEN_DESCRIPTION,
  },
];
const ANALYTICS_TRACK_CODES = ANALYTICS_TRACK_OPTIONS.map((option) => option.code);

/**
 * The module's track list once the popup's choices are applied.
 *
 * Entries the popup does not offer are kept, and kept where they were, so the popup can never undo
 * something the base config switched on. An offered entry that was switched off is removed; one
 * that was switched on and was not in the list is added at the end.
 */
const buildTrackList = (currentTrack, selectedCodes) => [
  ...currentTrack.filter((code) => !ANALYTICS_TRACK_CODES.includes(code) || selectedCodes.includes(code)),
  ...ANALYTICS_TRACK_CODES.filter((code) => selectedCodes.includes(code) && !currentTrack.includes(code)),
];

const NewAppModule = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const searchParams = new URLSearchParams(location.search);
  const campaignNumber = searchParams.get("campaignNumber");
  const projectType = searchParams.get("projectType");
  const tenantId = searchParams.get("tenantId");
  const viewMode = searchParams.get("viewMode") === "true";

  const schemaCode = `${CONSOLE_MDMS_MODULENAME}.FormConfig`;
  const { isLoading, data: mdmsData } = Digit.Hooks.useCustomAPIHook(
    Digit.Utils.campaign.getMDMSV2Criteria(
      tenantId,
      schemaCode,
      {
        project: campaignNumber,
      },
      `MDMSDATA-${schemaCode}-${campaignNumber}`,
      {
        enabled: !!campaignNumber,
        cacheTime: 0,
        staleTime: 0,
      }
    )
  );

  const { data: campaignData, isLoading: campaignLoading } = Digit.Hooks.useCustomAPIHook({
    url: `/project-factory/v1/project-type/search`,
    body: { CampaignDetails: { tenantId, campaignNumber } },
    config: {
      enabled: !!campaignNumber,
      cacheTime: 0,
      staleTime: 0,
      select: (d) => d?.CampaignDetails?.[0],
    },
  });

  // The campaign type, taken from the campaign itself rather than the URL. Not every screen that
  // navigates here passes it as a query param, and without it the strategy lookup below is empty,
  // no module looks like it belongs to a strategy, and every card appears configurable. The query
  // param stays as a fallback for when there is no campaign to read.
  const campaignProjectType = campaignData?.projectType || projectType;

  // The campaign type declares its delivery strategies, each of which may name the app module it
  // belongs to. Read here to build the module-to-strategy lookup used by isModuleEnabled below.
  const { data: projectTypeMdms, isLoading: projectTypeLoading } = Digit.Hooks.useCustomMDMS(
    tenantId,
    "HCM-PROJECT-TYPES",
    [{ name: "projectTypes" }],
    { enabled: !!campaignProjectType },
    { schemaCode: "HCM-PROJECT-TYPES.projectTypes" }
  );

  // Which app module belongs to which delivery strategy.
  //
  // A strategy names its module through `appModule`. Where the module is named after the strategy
  // itself the code is also registered directly, so a campaign type whose module and strategy
  // share a name needs no `appModule` entry at all.
  const moduleToMethod = useMemo(() => {
    const record = projectTypeMdms?.MdmsRes?.["HCM-PROJECT-TYPES"]?.projectTypes?.find((e) => e?.code === campaignProjectType);
    return getDeliveryMethods(record).reduce((acc, method) => {
      if (!method?.code) return acc;
      acc[method.code] = method.code;
      if (method.appModule) acc[method.appModule] = method.code;
      return acc;
    }, {});
  }, [projectTypeMdms, campaignProjectType]);

  const chosenMethods = useMemo(() => getCampaignDeliveryMethods(campaignData), [campaignData]);

  /**
   * A module that belongs to a delivery strategy can only be configured when that strategy was
   * chosen for the campaign. Modules that no strategy claims - which is every module for a
   * campaign type that declares no strategies - are left entirely to their own `active` flag.
   */
  const isModuleEnabled = (moduleName, active) => {
    if (active !== true) return false;
    const requiredMethod = moduleToMethod?.[moduleName];
    if (!requiredMethod) return true;
    return chosenMethods.includes(requiredMethod);
  };

  /**
   * Whether a module is disabled because the delivery strategy it belongs to was not chosen.
   *
   * A card can be disabled for two different reasons and the user needs to be able to tell them
   * apart: a module that MDMS has not switched on is not available to anyone yet, whereas this one
   * is available and simply not part of this campaign. Used for wording only - whether the card is
   * disabled at all is decided by isModuleEnabled above.
   */
  const isStrategyNotSelected = (moduleName, active) => {
    if (active !== true) return false;
    const requiredMethod = moduleToMethod?.[moduleName];
    return !!requiredMethod && !chosenMethods.includes(requiredMethod);
  };

  // Sort mdmsData by order
  const sortedMdmsData = mdmsData?.slice().sort((a, b) => {
    const orderA = a?.data?.order ?? Number.MAX_SAFE_INTEGER;
    const orderB = b?.data?.order ?? Number.MAX_SAFE_INTEGER;
    return orderA - orderB;
  });

  // The campaign type travels with the link. The configuration screen at the end of it names its
  // page tabs by campaign type, and this screen has already read it, so sending it on spares that
  // screen a second read of the campaign.
  const handleCardClick = (moduleName, version) => {
    navigate(
      `/${window.contextPath}/employee/campaign/app-config-init?campaignNumber=${campaignNumber}&flow=${moduleName}&version=${version}${
        campaignProjectType ? `&projectType=${encodeURIComponent(campaignProjectType)}` : ""
      }${viewMode ? "&viewMode=true" : ""}`
    );
  };

  // The module record whose analytics popup is open, and the codes switched on in it.
  const [analyticsRecord, setAnalyticsRecord] = useState(null);
  const [selectedTrackCodes, setSelectedTrackCodes] = useState([]);
  const [isSavingAnalytics, setIsSavingAnalytics] = useState(false);
  const [toast, setToast] = useState(null);

  const getModuleTitle = (moduleName) => t(Digit.Utils.locale.getTransformedLocale(`${campaignProjectType}_${moduleName}`));

  /**
   * Opens a module. A module whose config carries an analytics block first asks what the app
   * should record for it; every other module opens straight away, as before. In view mode the
   * campaign can no longer be changed, so the question is not asked either.
   */
  const handleModuleOpen = (record) => {
    const analytics = record?.data?.analytics;
    if (viewMode || !analytics || typeof analytics !== "object") {
      handleCardClick(record?.data?.name, record?.data?.version);
      return;
    }
    // A module with no track list yet starts with everything on, the same default the popup
    // describes. Otherwise the switches show what the config holds now.
    const currentTrack = Array.isArray(analytics.track) ? analytics.track : ANALYTICS_TRACK_CODES;
    setSelectedTrackCodes(ANALYTICS_TRACK_CODES.filter((code) => currentTrack.includes(code)));
    setAnalyticsRecord(record);
  };

  const closeAnalyticsPopup = () => {
    if (isSavingAnalytics) return;
    setAnalyticsRecord(null);
  };

  const toggleTrackCode = (code, isOn) => {
    setSelectedTrackCodes((previous) => (isOn ? [...previous.filter((c) => c !== code), code] : previous.filter((c) => c !== code)));
  };

  // Writes the new track list to the module's FormConfig, then opens the module. Nothing is
  // written when the switches match what is saved. Only `analytics.track` changes: `enabled`,
  // `screenContext` and the version are left alone, since a version above 1 is what marks a
  // module as configured on this page.
  const handleAnalyticsSave = async () => {
    const record = analyticsRecord;
    const analytics = record?.data?.analytics || {};
    const currentTrack = Array.isArray(analytics.track) ? analytics.track : [];
    const nextTrack = buildTrackList(currentTrack, selectedTrackCodes);
    const isUnchanged = Array.isArray(analytics.track) && nextTrack.length === currentTrack.length && nextTrack.every((code, i) => code === currentTrack[i]);

    if (!isUnchanged) {
      setIsSavingAnalytics(true);
      try {
        await Digit.CustomService.getResponse({
          url: `/${mdmsContext}/v2/_update/${schemaCode}`,
          body: {
            Mdms: {
              ...record,
              data: {
                ...record.data,
                analytics: { ...analytics, track: nextTrack },
              },
            },
          },
        });
      } catch (error) {
        console.error("Failed to save module analytics:", error);
        setIsSavingAnalytics(false);
        setToast({ type: "error", label: I18N_KEYS.CAMPAIGN_CREATE.APP_ANALYTICS_SAVE_FAILED });
        return;
      }
      setIsSavingAnalytics(false);
    }

    setAnalyticsRecord(null);
    handleCardClick(record?.data?.name, record?.data?.version);
  };

  // Waits for the campaign and the campaign type as well as the modules, since all three decide
  // which cards are configurable - rendering earlier would show every card enabled for a moment,
  // long enough to be clicked. Each is only waited for once it has actually been requested, so a
  // missing campaign or campaign type cannot leave the page loading forever.
  if (isLoading || (campaignNumber && campaignLoading) || (campaignProjectType && projectTypeLoading)) {
    // Page loader (nothing renders behind it) - OverlayLoader also brings the library's 6-dot animation
    // The loading state carries the same landmark and heading as the loaded one, so a slow load
    // does not leave a screen reader with no main region and no heading (axe landmark-one-main /
    // page-has-heading-one).
    return (
      <main style={{ display: "contents" }}>
        <h1 style={srOnlyStyle}>{t(I18N_KEYS.PAGES.HCM_CHOOSE_MODULE)}</h1>
        <Loader page={true} variant={"PageLoader"} loaderText={t(I18N_KEYS.CAMPAIGN_CREATE.LOADING_MODULE)} />
      </main>
    );
  }

  return (
    // The employee layout has no main landmark, so this screen marks its own (axe landmark-one-main,
    // region). The wrapper keeps its class and layout; only the tag changes.
    <main className="app-modules-select-wrapper">
      <div>
        <HeaderComponent className="campaign-header-module-style" style={{ marginBottom: "1rem" }}>
          <h1 style={{ margin: 0 }}>{t(I18N_KEYS.PAGES.HCM_CHOOSE_MODULE)}</h1>
        </HeaderComponent>
      </div>
      <EqualHeightWrapper deps={[sortedMdmsData]}>
        <div className="modules-container">
          {sortedMdmsData?.map((item, index) => {
            const isActive = isModuleEnabled(item?.data?.name, item?.data?.active);
            const isVisited = item?.data?.version > 1;

            // Checked before the configured states on purpose: a module whose strategy was removed
            // may well have been configured earlier, and offering to edit configuration that is no
            // longer part of the campaign would be misleading.
            const buttonLabel = isStrategyNotSelected(item?.data?.name, item?.data?.active)
              ? t(I18N_KEYS.CAMPAIGN_CREATE.STRATEGY_NOT_SELECTED_MODULE)
              : viewMode && isVisited
              ? t(I18N_KEYS.CAMPAIGN_CREATE.VIEW_CONFIGURATION)
              : isVisited
              ? t(I18N_KEYS.CAMPAIGN_CREATE.EDIT_CONFIGURATION)
              : isActive
              ? t(I18N_KEYS.CAMPAIGN_CREATE.CONFIGURE_MODULE)
              : t(I18N_KEYS.CAMPAIGN_CREATE.UPCOMING_MODULE);

            return (
              <Card
                key={item?.id || index}
                className={`module-card ${isActive ? "selected-card" : ""}`}
                // No onClick: Card turns itself into a role="button" whenever it gets one, which
                // made this card a button wrapping the focusable button below (axe
                // nested-interactive). The handler was empty anyway - the card never did anything,
                // so dropping it also removes a tab stop that announced as a button and did nothing.
                id={`setup-mobile-app-card-${item?.data?.name}`}
                // A module that can't be configured is shown greyed out on purpose. Marking the card
                // disabled tells assistive tech (and contrast checkers) that the pale title belongs to
                // an inactive control, which WCAG 1.4.3 exempts. No style targets this attribute.
                aria-disabled={!isActive ? "true" : undefined}
                style={{
                  cursor: "pointer",
                  position: "relative",
                }}
              >
                {/* Shown only on a card that is part of the campaign. A module configured earlier
                    and since left out is not marked done - its configuration is kept, and the tick
                    comes back if the strategy it belongs to is selected again. */}
                {isVisited && isActive && (
                  <SVG.CheckCircle
                    fill={"#00703C"}
                    width={"3rem"}
                    height={"3rem"}
                    style={{
                      position: "absolute",
                      left: "-10px",
                      top: "-14px",
                    }}
                  />
                )}
                {/* A card's title and description are named per campaign type. The module names
                    they are built from are the same for every type, so on their own they would
                    name this card in every campaign, and renaming it for one would rename it for
                    all. getTransformedLocale is what keeps the hyphenated types - CO-DELIVERY,
                    MR-DN - to the same code spelling the page tabs use. */}
                <HeaderComponent className={`detail-header ${isActive ? "selected-header" : ""}`}>
                  {t(Digit.Utils.locale.getTransformedLocale(`${campaignProjectType}_${item?.data?.name}`))}
                </HeaderComponent>
                <hr style={{ border: "1px solid #D6D5D4", width: "100%", margin: "0" }} />
                {/* A description on the record itself still wins and is shown as it stands: it is
                    text rather than a code, and nothing translates it. */}
                <p className="module-description">
                  {item?.data?.description ||
                    t(Digit.Utils.locale.getTransformedLocale(`MODULE_DESCRIPTION_${campaignProjectType}_${item?.data?.name}`))}
                </p>

                {/* The edit icon and the primary styling both follow the button being usable, so a
                    module that was configured earlier but is disabled now does not invite a click. */}
                <Button
                  type="button"
                  size="medium"
                  variation={isVisited ? "secondary" : isActive ? "primary" : "secondary"}
                  icon={isVisited && !viewMode && isActive ? "Edit" : null}
                  className={`campaign-module-button ${isActive ? "primaryButton" : "secondButton"}`}
                  label={buttonLabel}
                  title={buttonLabel}
                  onClick={(e) => {
                    e.stopPropagation(); // Prevent card click
                    if (isActive) {
                      // Handle button click for allowed modules
                      handleModuleOpen(item);
                    }
                  }}
                  isDisabled={!isActive}
                  id={`setup-mobile-app-card-${item?.data?.name}`}
                  style={{
                    marginTop: "1rem",
                    width: "100%",
                  }}
                />
              </Card>
            );
          })}
        </div>
      </EqualHeightWrapper>
      <Footer
        actionFields={[
          <Button
            icon="ArrowBack"
            label={t(I18N_KEYS.COMMON.GO_BACK)}
            title={t(I18N_KEYS.COMMON.GO_BACK)}
            onClick={() => {
              // Handle back navigation - could go to module selection or previous screen
              navigate(`/${window?.contextPath}/employee/campaign/view-details?campaignNumber=${campaignNumber}&tenantId=${tenantId}`);
            }}
            type="button"
            variation="secondary"
            style={{
              marginLeft: "4rem",
              minWidth: "12.5rem",
            }}
          />,
        ]}
        maxActionFieldsAllowed={5}
      />
      {analyticsRecord && (
        <PopUp
          type={"default"}
          className="app-analytics-popup"
          heading={t(I18N_KEYS.CAMPAIGN_CREATE.APP_ANALYTICS_HEADING)}
          description={t(I18N_KEYS.CAMPAIGN_CREATE.APP_ANALYTICS_DESCRIPTION, {
            module: getModuleTitle(analyticsRecord?.data?.name),
          })}
          onClose={closeAnalyticsPopup}
          onOverlayClick={closeAnalyticsPopup}
          children={[
            <div key="analytics-options" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              {ANALYTICS_TRACK_OPTIONS.map((option) => {
                const label = t(option.label);
                return (
                  <Card
                    key={option.code}
                    type={"secondary"}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "1rem",
                      margin: 0,
                      padding:"16px"
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 700, color: "#0B4B66", marginBottom: "0.25rem" }}>{label}</div>
                      <div style={{ color: "#505A5F" }}>{t(option.description)}</div>
                    </div>
                    {/* The visible title above names the switch; the description is extra detail
                        a sighted user reads beside it, so the switch is named by the title only. */}
                    <Switch
                      label=""
                      ariaLabel={label}
                      isCheckedInitially={selectedTrackCodes.includes(option.code)}
                      onToggle={(value) => toggleTrackCode(option.code, Boolean(value))}
                      shapeOnOff
                      disable={isSavingAnalytics}
                    />
                  </Card>
                );
              })}
            </div>,
          ]}
          footerChildren={[
            <Button
              key="analytics-back"
              type="button"
              variation="secondary"
              icon="ArrowBack"
              label={t(I18N_KEYS.COMMON.BACK)}
              title={t(I18N_KEYS.COMMON.BACK)}
              onClick={closeAnalyticsPopup}
              isDisabled={isSavingAnalytics}
            />,
            <Button
              key="analytics-save"
              type="button"
              variation="primary"
              label={t(I18N_KEYS.CAMPAIGN_CREATE.APP_ANALYTICS_SAVE)}
              title={t(I18N_KEYS.CAMPAIGN_CREATE.APP_ANALYTICS_SAVE)}
              onClick={handleAnalyticsSave}
              isDisabled={isSavingAnalytics}
            />,
          ]}
        />
      )}
      {toast && <Toast type={toast.type} label={t(toast.label)} onClose={() => setToast(null)} />}
    </main>
  );
};

export default NewAppModule;
