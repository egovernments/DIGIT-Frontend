import React, { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { I18N_KEYS } from "../../utils/i18nKeyConstants";
import useCampaignStore from "../../hooks/useCampaignStore";
import {
  Card,
  LabelFieldPair,
  CardLabel,
  HeaderComponent,
  Loader,
  NoResultsFound,
  PopUp,
  Button,
  TextInput,
  Tag,
} from "@egovernments/digit-ui-components";

const MAX_VISIBLE_LEVELS = 5;
const SELECT_HIERARCHY_HINT_ID = "select-hierarchy-hint";

const hasDependentData = (formData) => {
  // Check for actual data content, not just key existence — IndexedDB keys
  // can persist across sessions/campaigns and produce false positives.
  const hasBoundarySelections =
    formData?.HCM_CAMPAIGN_SELECTING_BOUNDARY_DATA?.boundaryType?.selectedData?.length > 0;
  const hasUploadedBoundary =
    formData?.HCM_CAMPAIGN_UPLOAD_BOUNDARY_DATA?.uploadBoundary?.uploadedFile?.length > 0;
  const hasUploadedFacility =
    formData?.HCM_CAMPAIGN_UPLOAD_FACILITY_DATA?.uploadFacility?.uploadedFile?.length > 0;
  const hasUploadedUser =
    formData?.HCM_CAMPAIGN_UPLOAD_USER_DATA?.uploadUser?.uploadedFile?.length > 0;
  const hasUploadedUnified =
    formData?.HCM_CAMPAIGN_UPLOAD_UNIFIED_DATA?.uploadUnified?.uploadedFile?.length > 0;
  return !!(
    hasBoundarySelections ||
    hasUploadedBoundary ||
    hasUploadedFacility ||
    hasUploadedUser ||
    hasUploadedUnified
  );
};

// Sort boundary levels from root (null parent) down to leaf
const sortBoundaryHierarchy = (boundaryHierarchy = []) => {
  const sorted = [];
  let currentParent = null;
  const remaining = [...boundaryHierarchy];
  while (remaining.length > 0) {
    const idx = remaining.findIndex(
      (b) => b.parentBoundaryType === currentParent,
    );
    if (idx === -1) break;
    sorted.push(remaining[idx]);
    currentParent = remaining[idx].boundaryType;
    remaining.splice(idx, 1);
  }
  return sorted;
};

const SelectHierarchy = ({ onSelect, formData, ...props }) => {
  const { t } = useTranslation();
  const tenantId = Digit.ULBService.getCurrentTenantId();
  const [formStorageData, , clearFormStorageData] = useCampaignStore("HCM_CAMPAIGN_MANAGER_FORM_DATA", {});
  const [, , clearUploadIdData] = useCampaignStore("HCM_CAMPAIGN_MANAGER_UPLOAD_ID", null);
  const [hierarchyValue, setHierarchyValue] = useCampaignStore("HCM_CAMPAIGN_SELECTED_HIERARCHY", null);
  const [hierarchyCodeValue, setHierarchyCodeValue, clearHierarchyCodeValue] = useCampaignStore("HCM_CAMPAIGN_SELECTED_HIERARCHY_CODE", null);

  // Single API call to get all hierarchies with their boundary levels
  const { data: hierarchyData, isLoading } = Digit.Hooks.useCustomAPIHook({
    url: `/boundary-service/boundary-hierarchy-definition/_search`,
    body: {
      BoundaryTypeHierarchySearchCriteria: {
        tenantId,
        limit: 500,
        offset: 0,
      },
    },
  });

  const allHierarchyDefinitions = hierarchyData?.BoundaryHierarchy || [];

  // Parallel existence check for all hierarchies — shown as tags on each card
  const [boundaryStatusMap, setBoundaryStatusMap] = useState({});
  // Shape: { [hierarchyType]: "loading" | "active" | "inactive" | "error" }
  // "error" = network/auth failure (indistinguishable from absence); no tag is shown.

  useEffect(() => {
    if (!allHierarchyDefinitions.length) return;
    let cancelled = false;

    const initialMap = {};
    allHierarchyDefinitions.forEach((d) => { initialMap[d.hierarchyType] = "loading"; });
    setBoundaryStatusMap(initialMap);

    // Batched to avoid firing up to 500 simultaneous POSTs when many hierarchies exist.
    const BATCH_SIZE = 5;
    const defs = allHierarchyDefinitions;

    (async () => {
      const results = [];
      for (let i = 0; i < defs.length; i += BATCH_SIZE) {
        if (cancelled) return;
        const batch = defs.slice(i, i + BATCH_SIZE);
        const batchResults = await Promise.all(
          batch.map((d) =>
            Digit.CustomService.getResponse({
              url: `/boundary-service/boundary-relationships/_search`,
              useCache: false,
              method: "POST",
              params: {
                tenantId,
                hierarchyType: d.hierarchyType,
                includeChildren: false,
                limit: 1,
              },
              body: {},
            })
              .then((res) => ({
                hierarchyType: d.hierarchyType,
                hasData: !!(res?.TenantBoundary?.[0]?.boundary?.length),
              }))
              // null = request failed; treat as unknown, not as confirmed-inactive
              .catch(() => ({ hierarchyType: d.hierarchyType, hasData: null }))
          )
        );
        results.push(...batchResults);
      }

      if (cancelled) return;
      const map = {};
      results.forEach((r) => {
        map[r.hierarchyType] = r.hasData === true ? "active" : r.hasData === false ? "inactive" : "error";
      });
      setBoundaryStatusMap(map);
    })();

    // Cancels stale in-flight batches if definitions or tenant change mid-flight
    return () => { cancelled = true; };
  }, [allHierarchyDefinitions, tenantId]);

  const [selected, setSelected] = useState(
    formData?.SelectHierarchy?.hierarchy ||
      hierarchyValue ||
      null,
  );
  const [pendingSelection, setPendingSelection] = useState(null);
  const [showConfirmPopup, setShowConfirmPopup] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  // { hierarchyType: string, levels: array } | null
  const [viewAllPopup, setViewAllPopup] = useState(null);

  // If selected was initialized without a code (e.g. from session set by CampaignDetails which only stores name),
  // enrich it with the code from the dedicated code key — runs once on mount
  useEffect(() => {
    if (selected?.name && !selected?.code) {
      if (hierarchyCodeValue) setSelected({ name: selected.name, code: hierarchyCodeValue });
    }
  }, []);

  const {
    data: boundaryData,
    isLoading: isBoundaryLoading,
  } = Digit.Hooks.campaign.useBoundaryRelationshipSearch({
    BOUNDARY_HIERARCHY_TYPE: selected?.name,
    tenantId,
  });

  // When code is absent on either side (e.g. loaded from draft API which only stores name),
  // fall back to name-only comparison to avoid blocking the selection display.
  const isSameHierarchy = (a, b) => {
    if (!a || !b) return false;
    if (a.name !== b.name) return false;
    if (a.code && b.code) return a.code === b.code;
    return true;
  };

  const onHierarchySelect = (value) => {
    if (isSameHierarchy(selected, value)) return;
    const isHierarchyChanged = hierarchyValue && !isSameHierarchy(hierarchyValue, value);
    if (isHierarchyChanged && hasDependentData(formStorageData)) {
      setPendingSelection(value);
      setShowConfirmPopup(true);
    } else {
      setSelected(value);
    }
  };

  const onConfirmChange = () => {
    clearFormStorageData();
    clearUploadIdData();
    clearHierarchyCodeValue();
    setSelected(pendingSelection);
    setPendingSelection(null);
    setShowConfirmPopup(false);
  };

  const onCancelChange = () => {
    setPendingSelection(null);
    setShowConfirmPopup(false);
  };

  useEffect(() => {
    if (selected) {
      setHierarchyValue(selected);
      if (selected.code) {
        setHierarchyCodeValue(selected.code);
      } else {
        clearHierarchyCodeValue();
      }
      onSelect("SelectHierarchy", {
        hierarchy: selected,
        hasBoundaryData: !!(boundaryData && boundaryData.length > 0),
        isBoundaryLoading,
      });
    }
  }, [selected, boundaryData, isBoundaryLoading]);

  if (isLoading) {
    return <Loader className="digit-center-loader"/>;
  }

  const filteredHierarchies = allHierarchyDefinitions.filter((definition) =>
    t(definition.hierarchyType)
      .toLowerCase()
      .includes(searchQuery.trim().toLowerCase()),
  );

  return (
    <React.Fragment>
      <Card className="select-hierarchy-step-card">
        {/* // TODO: Once boundary management screens are updated, this can be redirected 
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <HeaderComponent
            styles={{maxWidth:"80%"}}
            className="digit-header-content digit-card-section-header titleStyle date-selection"
          >
            {t(I18N_KEYS.CAMPAIGN_CREATE.HCM_SELECT_HIERARCHY_HEADER)}
          </HeaderComponent>
          <Button
            variation="secondary"
            label={t(I18N_KEYS.CAMPAIGN_CREATE.CREATE_NEW_HIERARCHY)}
            size="large"
            icon="AddCircle"
            onClick={() => {
              window.location.href = `/${window.contextPath}/employee/workbench/create-boundary-hierarchy-type`;
            }}
          />
        </div> */}
        <HeaderComponent headingLevel={2}
          styles={{}}
          className="digit-header-content digit-card-section-header titleStyle date-selection"
        >
          {t(I18N_KEYS.CAMPAIGN_CREATE.HCM_SELECT_HIERARCHY_HEADER)}
        </HeaderComponent>
        {/* id: the hierarchy select buttons below reference this hint via aria-describedby (WCAG 1.3.1) */}
        <p id={SELECT_HIERARCHY_HINT_ID} className="dates-description digit-header-content SubHeadingClass" style={{marginBottom:"0rem",width:"100%",maxWidth:"100%"}}>
          {t(I18N_KEYS.CAMPAIGN_CREATE.HCM_SELECT_HIERARCHY_DESC)}
        </p>
        <LabelFieldPair
          className="select-hierarchy-search-wrap"
          vertical={true}
          removeMargin={true}
        >
          <CardLabel style={{width:"100%"}} className="select-hierarchy-search-label">
            {t(I18N_KEYS.CAMPAIGN_CREATE.HCM_SEARCH)}
          </CardLabel>
          <div className="digit-field select-hierarchy-search-bar-field" style={{ width: "100%" }}>
            <TextInput
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className={"select-hierarchy-search-bar"}
              placeholder= {t(I18N_KEYS.CAMPAIGN_CREATE.HCM_SEARCH_BY_HIERARCHY_NAME)}
            />
          </div>
        </LabelFieldPair>
        <div className="select-hierarchy-campaign-selection-cards-wrap">
          {filteredHierarchies.map((definition) => {
            const levels = sortBoundaryHierarchy(
              definition?.boundaryHierarchy || [],
            );
            const hierarchy = { name: definition.hierarchyType };
            const isSelected = isSameHierarchy(selected, hierarchy);
            const hasMoreLevels = levels.length > MAX_VISIBLE_LEVELS;
            const isDisabled = levels.length === 0;

            return (
              <Card
                key={definition.id || definition.hierarchyType}
                onClick={isDisabled ? undefined : () => onHierarchySelect(hierarchy)}
                // Selecting a hierarchy and opening "view all levels" are two separate actions, so
                // they have to be two separate controls. Card otherwise makes any card with an
                // onClick a role="button", which would put the levels button inside a control and
                // merge its label into the card's name (axe nested-interactive). The card stays a
                // plain clickable container - these three win because Card spreads ...props last -
                // and the heading below becomes the control that selects.
                role={undefined}
                tabIndex={undefined}
                onKeyDown={undefined}
                className={`select-hierarchy-campaign-selection-card ${isSelected ? "selected" : ""} ${isDisabled ? "disabled" : ""}`}
              >
                <div className="select-hierarchy-campaign-selection-card-name-row">
                  {/* Carries the same class as the span it replaced; the Tailwind reset strips a
                      button's background, border, padding, margin and font, so only the two
                      properties that reset does not cover are set here. */}
                  <button
                    type="button"
                    className="select-hierarchy-campaign-selection-card-name"
                    style={{ textAlign: "left", cursor: "pointer" }}
                    aria-pressed={isSelected}
                    aria-describedby={SELECT_HIERARCHY_HINT_ID}
                    disabled={isDisabled}
                    onClick={(e) => {
                      e.stopPropagation();
                      onHierarchySelect(hierarchy);
                    }}
                  >
                    {t(definition.hierarchyType)}
                  </button>
                  {!isDisabled && boundaryStatusMap[definition.hierarchyType] === "active" && (
                    <Tag
                      label={t(I18N_KEYS.CAMPAIGN_CREATE.HCM_HIERARCHY_BOUNDARY_DATA_ACTIVE)}
                      type="success"
                      stroke={true}
                      showIcon={false}
                    />
                  )}
                  {!isDisabled && boundaryStatusMap[definition.hierarchyType] === "inactive" && (
                    <Tag
                      label={t(I18N_KEYS.CAMPAIGN_CREATE.HCM_HIERARCHY_BOUNDARY_DATA_INACTIVE)}
                      type="error"
                      stroke={true}
                      showIcon={false}
                    />
                  )}
                </div>
                {levels.length > 0 ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                    {levels.slice(0, MAX_VISIBLE_LEVELS).map((level, index) => (
                      <div
                        key={level.boundaryType}
                        className="select-hierarchy-campaign-selection-card-level-wrap"
                      >
                        <div className="select-hierarchy-campaign-selection-card-level-name">
                          L{index + 1}
                        </div>
                        <div className="select-hierarchy-campaign-selection-card-level-name-value">
                          {t(level.boundaryType)}
                        </div>
                      </div>
                    ))}
                    {hasMoreLevels && (
                      <Button
                        variation="link"
                        size="medium"
                        className="select-hierarchy-view-more-btn"
                        label={t(I18N_KEYS.CAMPAIGN_CREATE.HCM_VIEW_ALL_LEVELS)}
                        icon="Visibility"
                        onClick={(e) => {
                          e.stopPropagation();
                          setViewAllPopup({
                            hierarchyType: definition.hierarchyType,
                            levels,
                          });
                        }}
                      />
                    )}
                  </div>
                ) : (
                  <span style={{ fontSize: "16px", color: "#505A5F" }}>
                    {t(I18N_KEYS.CAMPAIGN_CREATE.HCM_NO_BOUNDARY_LEVELS)}
                  </span>
                )}
              </Card>
            );
          })}
        </div>
        {filteredHierarchies.length === 0 && searchQuery.trim().length > 0 && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              width: "100%",
              height: "100%",
            }}
          >
            <NoResultsFound width={280} height={220} />
          </div>
        )}
      </Card>

      {viewAllPopup && (
        <PopUp
          className="hierarchy-view-all-popup"
          heading={t(viewAllPopup.hierarchyType)}
          onOverlayClick={() => setViewAllPopup(null)}
          onClose={() => setViewAllPopup(null)}
          children={[
            <div key="levels-list" className="hierarchy-view-all-levels-list">
              {viewAllPopup.levels.map((level, index) => (
                <div
                  key={level.boundaryType}
                  className="select-hierarchy-campaign-selection-card-level-wrap"
                >
                  <div className="select-hierarchy-campaign-selection-card-level-name">
                    L{index + 1}
                  </div>
                  <div className="select-hierarchy-campaign-selection-card-level-name-value">
                    {t(level.boundaryType)}
                  </div>
                </div>
              ))}
            </div>,
          ]}
        />
      )}

      {showConfirmPopup && (
        <PopUp
          className="hierarchy-change-popup"
          type="alert"
          alertHeading={t(I18N_KEYS.CAMPAIGN_CREATE.HCM_HIERARCHY_CHANGE_WARNING_TITLE)}
          alertMessage={t(I18N_KEYS.CAMPAIGN_CREATE.HCM_HIERARCHY_CHANGE_WARNING_DESC)}
          onOverlayClick={onCancelChange}
          onClose={onCancelChange}
          footerclassName={"hierarchy-change-popup-footer"}
          equalWidthButtons={true}
          footerChildren={[
              <Button
              key="cancel"
              type="button"
              size="large"
              variation="secondary"
              label={t(I18N_KEYS.CAMPAIGN_CREATE.HCM_HIERARCHY_CHANGE_CANCEL)}
              title={t(I18N_KEYS.CAMPAIGN_CREATE.HCM_HIERARCHY_CHANGE_CANCEL)}
              onClick={onCancelChange}
            />,
            <Button
              key="confirm"
              type="button"
              size="large"
              variation="primary"
              label={t(I18N_KEYS.CAMPAIGN_CREATE.HCM_HIERARCHY_CHANGE_CONFIRM)}
              title={t(I18N_KEYS.CAMPAIGN_CREATE.HCM_HIERARCHY_CHANGE_CONFIRM)}
              onClick={onConfirmChange}
            />,
          ]}
          showAlertAsSvg={true}
        />
      )}
    </React.Fragment>
  );
};

export default SelectHierarchy;
