import React, { useRef, useState, useCallback, useMemo, useEffect } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { I18N_KEYS } from "../../../utils/i18nKeyConstants";
import {
  RadioButtons,
  TextInput,
  Chip,
  Button,
  LabelFieldPair,
  Dropdown,
  CardLabel,
  Card,
  CardHeader,
  PopUp,
  Loader,
  Toast,
} from "@egovernments/digit-ui-components";
import { useDeliveryRules } from './useDeliveryRules';
import AddProducts from "./AddProductscontext";
import { PRIMARY_COLOR } from "../../../utils";
import getMDMSUrl from "../../../utils/getMDMSUrl";

const DustbinIcon = React.memo(() => (
  <svg width="12" height="16" viewBox="0 0 12 16" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path
      d="M0.999837 13.8333C0.999837 14.75 1.74984 15.5 2.6665 15.5L9.33317 15.5C10.2498 15.5 10.9998 14.75 10.9998 13.8333L10.9998 3.83333L0.999837 3.83333L0.999837 13.8333ZM11.8332 1.33333L8.9165 1.33333L8.08317 0.5L3.9165 0.5L3.08317 1.33333L0.166504 1.33333L0.166504 3L11.8332 3V1.33333Z"
      fill={PRIMARY_COLOR}
    />
  </svg>
));

const useDropdownOptions = (schemaCode, tenantId) => {
  const [options, setOptions] = useState([]);
  const [loading, setLoading] = useState(false);

  const fetchOptions = useCallback(async (code) => {
    if (!code) {
      setOptions([]);
      return;
    }

    setLoading(true);
    try {
      const url = getMDMSUrl(true);
      const response = await Digit.CustomService.getResponse({
        url: `${url}/v1/_search`,
        body: {
          MdmsCriteria: {
            tenantId: tenantId,
            moduleDetails: [{
              moduleName: code.split(".")[0],
              masterDetails: [{
                name: code.split(".")[1],
              }],
            }],
          },
        },
      });
      
      const moduleName = code.split(".")[0];
      const schemaName = code.split(".")[1];
      const data = response?.MdmsRes?.[moduleName]?.[schemaName] || [];
      setOptions(data);
    } catch (error) {
      console.error("Error fetching dropdown options:", error);
      setOptions([]);
    } finally {
      setLoading(false);
    }
  }, [tenantId]);

  return { options, loading, fetchOptions };
};

const AddAttributeField = React.memo(({
  rule,
  attribute,
  attributeConfig,
  operatorConfig,
  projectConfig,
  canDelete,
  onDelete,
}) => {
  const { updateAttributeField } = useDeliveryRules();
  const { t } = useTranslation();
  const tenantId = Digit.ULBService.getCurrentTenantId();
  
  const { options: dropdownOptions, loading: optionsLoading, fetchOptions } = useDropdownOptions(null, tenantId);

  // Memoize selected attribute and operator
  const selectedAttribute = useMemo(() => {
    const found = attributeConfig?.find(item => item.code === attribute?.attribute?.code) || null;
    return found;
  }, [attributeConfig, attribute?.attribute?.code]);

  const selectedOperator = useMemo(() => {
    const found = operatorConfig?.find(item => item.code === attribute?.operator?.code) || null;
    return found;
  }, [operatorConfig, attribute?.operator?.code]);

  // Memoize available attributes (exclude already selected ones)
  const availableAttributes = useMemo(() => {
    const usedCodes = rule.attributes
      .filter(attr => attr.key !== attribute.key && attr.attribute?.code)
      .map(attr => attr.attribute.code);
    
    const available = attributeConfig?.filter(item => !usedCodes.includes(item.code)) || [];
    return available;
  }, [attributeConfig, rule.attributes, attribute.key]);

  // Memoize allowed operators for selected attribute
  const allowedOperators = useMemo(() => {
    if (!selectedAttribute?.allowedOperators) {
      return operatorConfig || [];
    }
    const filtered = operatorConfig?.filter(op => selectedAttribute.allowedOperators.includes(op.code)) || [];
    return filtered;
  }, [selectedAttribute, operatorConfig]);

  const selectedDropdownValue = useMemo(() => {
    if (!attribute?.value) return null;

    // If value is already an object with code, use it
    if (typeof attribute.value === 'object' && attribute.value.code) {
      return attribute.value;
    }

    // If value is a string, find the matching option
    if (typeof attribute.value === 'string' && dropdownOptions.length > 0) {
      // Try to find by code first
      const matchedOption = dropdownOptions.find(opt => opt.code === attribute.value);
      if (matchedOption) {
        return matchedOption;
      }

      // If no exact code match, try case-insensitive match
      const caseInsensitiveMatch = dropdownOptions.find(
        opt => opt.code?.toLowerCase() === attribute.value.toLowerCase()
      );
      if (caseInsensitiveMatch) {
        return caseInsensitiveMatch;
      }
    }

    return null;
  }, [attribute?.value, dropdownOptions]);

  // Fetch dropdown options when attribute changes
  React.useEffect(() => {
    if (selectedAttribute?.valuesSchema) {
      fetchOptions(selectedAttribute.valuesSchema);
    }
  }, [selectedAttribute?.valuesSchema, fetchOptions]);

  const handleAttributeChange = useCallback((value) => {
    updateAttributeField(rule.ruleKey, attribute.key, 'attribute', value);
  }, [updateAttributeField, rule.ruleKey, attribute.key]);

  const handleOperatorChange = useCallback((value) => {
    updateAttributeField(rule.ruleKey, attribute.key, 'operator', value);
  }, [updateAttributeField, rule.ruleKey, attribute.key]);

  const handleValueChange = useCallback((e) => {
    let val = e.target.value;
    val = val.replace(/[^\d.]/g, "");
    val = val.match(/^\d*\.?\d{0,2}/)[0] || "";

    if (isNaN(val) || [" ", "e", "E"].some(f => val.includes(f))) {
      return;
    }
    if (val.length > 10) return;

    updateAttributeField(rule.ruleKey, attribute.key, 'value', val);
  }, [updateAttributeField, rule.ruleKey, attribute.key]);

  const handleDropdownValueChange = useCallback((value) => {
    updateAttributeField(rule.ruleKey, attribute.key, 'value', value?.code);
  }, [updateAttributeField, rule.ruleKey, attribute.key]);

  const handleRangeValueChange = useCallback((e, range) => {
    let val = e.target.value;
    val = val.replace(/[^\d.]/g, "");
    val = val.match(/^\d*\.?\d{0,2}/)[0] || "";

    if (isNaN(val) || [" ", "e", "E"].some(f => val.includes(f))) {
      return;
    }
    if (val.length > 10) return;

    const field = range === "to" ? "toValue" : "fromValue";
    updateAttributeField(rule.ruleKey, attribute.key, field, val);
  }, [updateAttributeField, rule.ruleKey, attribute.key]);

  const isRangeOperator = attribute?.operator?.code === "IN_BETWEEN";
  const isDropdownValue = selectedAttribute?.valuesSchema ||
    (typeof attribute?.value === "string" && /^[a-zA-Z]+$/.test(attribute?.value));

  // Screen-reader names for the fields below.
  // Every condition shows the same labels (Attribute, Operator, From, To, Value), so on their own
  // the fields all sound alike. Each name starts with the visible label and adds which condition
  // and attribute it belongs to, e.g. "From (Delivery condition 1, Age)". Nothing on screen changes.
  // Passed as ariaLabel: TextInput's `label` is its visible label, and the visible labels here come
  // from the CardLabels.
  const attributeLabel = t(I18N_KEYS.COMPONENTS.CAMPAIGN_ATTRIBUTE_LABEL);
  const attributeRowNumber = rule.attributes.findIndex((attr) => attr.key === attribute.key) + 1;
  const conditionName = `${t(I18N_KEYS.PAGES.CAMPAIGN_DELIVERY_RULE_LABEL)} ${rule.ruleKey}`;
  // Name the row by its chosen attribute; before one is chosen, use "Attribute <row number>".
  const attributeContext = selectedAttribute?.i18nKey
    ? t(selectedAttribute.i18nKey)
    : `${attributeLabel} ${attributeRowNumber}`;
  const fieldName = (visibleLabel) => `${visibleLabel} (${conditionName}, ${attributeContext})`;


  return (
    <div className="attribute-field-wrapper">
      <LabelFieldPair style={{ marginBottom: "0rem" }} className="add-attribute-field">
        <CardLabel isMandatory className="card-label-smaller add-attribute-field-label">
          {t(I18N_KEYS.COMPONENTS.CAMPAIGN_ATTRIBUTE_LABEL)}
        </CardLabel>
        <Dropdown
          className="form-field"
          showToolTip
          ariaLabel={`${attributeLabel} ${attributeRowNumber} (${conditionName})`}
          selected={selectedAttribute}
          disable={false}
          isMandatory
          option={availableAttributes}
          select={handleAttributeChange}
          optionKey="i18nKey"
          t={t}
        />
      </LabelFieldPair>

      <LabelFieldPair style={{ marginBottom: "0rem" }} className="add-attribute-field">
        <CardLabel isMandatory className="card-label-smaller add-attribute-field-label">
          {t(I18N_KEYS.COMPONENTS.CAMPAIGN_OPERATOR_LABEL)}
        </CardLabel>
        <Dropdown
          className="form-field"
          ariaLabel={fieldName(t(I18N_KEYS.COMPONENTS.CAMPAIGN_OPERATOR_LABEL))}
          selected={selectedOperator}
          isMandatory
          option={allowedOperators}
          showToolTip
          select={handleOperatorChange}
          optionKey="code"
          t={t}
        />
      </LabelFieldPair>

      {isRangeOperator ? (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1rem" }}>
          <LabelFieldPair style={{ marginBottom: "0rem" }} className="add-attribute-field">
            <CardLabel className="card-label-smaller add-attribute-field-label">{t(I18N_KEYS.PAGES.CAMPAIGN_FROM_LABEL)}</CardLabel>
            <TextInput
              ariaLabel={fieldName(t(I18N_KEYS.PAGES.CAMPAIGN_FROM_LABEL))}
              value={attribute?.fromValue || ""}
              onChange={(e) => handleRangeValueChange(e, "from")}
              disable={false}
            />
          </LabelFieldPair>
          <LabelFieldPair style={{ marginBottom: "0rem" }} className="add-attribute-field">
            <CardLabel className="card-label-smaller add-attribute-field-label">{t(I18N_KEYS.PAGES.CAMPAIGN_TO_LABEL)}</CardLabel>
            <TextInput
              ariaLabel={fieldName(t(I18N_KEYS.PAGES.CAMPAIGN_TO_LABEL))}
              value={attribute?.toValue || ""}
              onChange={(e) => handleRangeValueChange(e, "to")}
              disable={false}
            />
          </LabelFieldPair>
        </div>
      ) : (
        <LabelFieldPair style={{ marginBottom: "0rem" }} className="add-attribute-field">
          <CardLabel className="card-label-smaller add-attribute-field-label">{t(I18N_KEYS.COMPONENTS.CAMPAIGN_VALUE_LABEL)}</CardLabel>
          <div className="field" style={{ display: "flex", width: "100%" }}>
            {isDropdownValue ? (
              optionsLoading ? (
                <Loader />
              ) : (
                <Dropdown
                  className="form-field"
                  ariaLabel={fieldName(t(I18N_KEYS.COMPONENTS.CAMPAIGN_VALUE_LABEL))}
                  selected={selectedDropdownValue}
                  disable={false}
                  isMandatory
                  option={dropdownOptions}
                  select={handleDropdownValueChange}
                  optionKey="code"
                  t={t}
                />
              )
            ) : (
              <TextInput
                textInputStyle={{ width: "100%" }}
                ariaLabel={fieldName(t(I18N_KEYS.COMPONENTS.CAMPAIGN_VALUE_LABEL))}
                value={attribute?.value || ""}
                onChange={handleValueChange}
                disable={false}
              />
            )}
          </div>
        </LabelFieldPair>
      )}

      {canDelete && (
        <Button
          variation="teritiary"
          size="medium"
          style={{ marginTop: "20px" }}
          label={t(I18N_KEYS.COMPONENTS.CAMPAIGN_DELETE_ROW_TEXT)}
          title={t(I18N_KEYS.COMPONENTS.CAMPAIGN_DELETE_ROW_TEXT)}
          icon="Delete"
          onClick={onDelete}
        />
      )}
    </div>
  );
});

const AddAttributeWrapper = React.memo(({ 
  rule, 
  attributeConfig, 
  operatorConfig, 
  projectConfig 
}) => {
  const { addAttributeToRule, removeAttributeFromRule } = useDeliveryRules();
  const { t } = useTranslation();

  const handleAddAttribute = useCallback(() => {
    addAttributeToRule(rule.ruleKey);
  }, [addAttributeToRule, rule.ruleKey]);

  const handleRemoveAttribute = useCallback((attributeKey) => {
    removeAttributeFromRule(rule.ruleKey, attributeKey);
  }, [removeAttributeFromRule, rule.ruleKey]);

  const canAddMore = !projectConfig?.attrAddDisable && 
    rule.attributes.length < (attributeConfig?.length || 0);

  return (
    <Card className="attribute-container">
      {rule.attributes.map((attribute) => (
        <AddAttributeField
          key={attribute.key}
          rule={rule}
          attribute={attribute}
          attributeConfig={attributeConfig}
          operatorConfig={operatorConfig}
          projectConfig={projectConfig}
          canDelete={rule.attributes.length > 1}
          onDelete={() => handleRemoveAttribute(attribute.key)}
        />
      ))}
      
      {canAddMore && (
        <Button
          variation="secondary"
          label={t(I18N_KEYS.PAGES.CAMPAIGN_ADD_MORE_ATTRIBUTE_TEXT)}
          title={t(I18N_KEYS.PAGES.CAMPAIGN_ADD_MORE_ATTRIBUTE_TEXT)}
          className="add-attribute hover"
          icon="AddIcon"
          onClick={handleAddAttribute}
        />
      )}
    </Card>
  );
});

const AddDeliveryRule = React.memo(({ 
  rule, 
  attributeConfig, 
  operatorConfig, 
  deliveryTypeConfig,
  projectConfig,
  canDelete,
  onDelete 
}) => {

  const { updateRuleProducts, updateRuleDeliveryType, activeDelivery } = useDeliveryRules();
  // Delivery strategy tabs are rendered without a card of their own, so this card sits directly
  // beneath them and drops its top margin. Cycle tabs keep their card and the default spacing.
  const isMethodMode = !!activeDelivery?.deliveryMethod;
  const { t } = useTranslation();
  const [showModal, setShowModal] = useState(false);
  const [showToast, setShowToast] = useState(null);
  const prodRef = useRef();

  const closeToast = useCallback(() => setShowToast(null), []);

  useEffect(() => {
    if (showToast) {
      const timer = setTimeout(closeToast, 5000);
      return () => clearTimeout(timer);
    }
  }, [showToast, closeToast]);

  const handleRemoveProduct = useCallback((productItem) => {
    const updatedProducts = rule.products
      .filter(product => product.value !== productItem.value)
      .map((product, index) => ({ ...product, key: index + 1 }));

    updateRuleProducts(rule.ruleKey, updatedProducts);
  }, [rule.products, rule.ruleKey, updateRuleProducts]);


  const confirmResources = useCallback(() => {
    const products = prodRef.current || [];
    const isValid = products.every(item => item?.quantity && item?.value);

    if (!isValid) {
      setShowToast({ key: "error", label: I18N_KEYS.PAGES.CAMPAIGN_PRODUCTS_SELECT_ALL_VALIDATION });
      return;
    }

    updateRuleProducts(rule.ruleKey, products);
    setShowModal(false);
  }, [rule.ruleKey, updateRuleProducts]);

  return (
    <>
      <Card className={`delivery-rule-container${isMethodMode ? " delivery-strategy-rule-container" : ""}`}>
        <CardHeader styles={{ display: "flex", justifyContent: "space-between" }} className="card-header-delivery">
          <p className="title">
            {t(I18N_KEYS.PAGES.CAMPAIGN_DELIVERY_RULE_LABEL)} {rule.ruleKey}
          </p>
          {canDelete && (
            <Button
              variation="teritiary"
              size="large"
              title={t(I18N_KEYS.PAGES.CAMPAIGN_DELETE_CONDITION_LABEL)}
              label={t(I18N_KEYS.PAGES.CAMPAIGN_DELETE_CONDITION_LABEL)}
              icon={"Delete"}
              onClick={onDelete}
            />
          )}
        </CardHeader>

        {/* {deliveryTypeConfig && deliveryTypeConfig?.length > 0 && (
          <LabelFieldPair style={{ marginTop: "1.5rem", marginBottom: "1.5rem" }} className="delivery-type-radio">
            <div className="deliveryType-labelfield">
              <span className="bold">{t(I18N_KEYS.PAGES.HCM_DELIVERY_TYPE)}</span>
            </div>
            <RadioButtons
              options={deliveryTypeConfig}
              selectedOption={selectedDeliveryType}
              optionsKey="code"
              value={selectedDeliveryType?.code}
              onSelect={handleDeliveryTypeChange}
              t={t}
              disabled={false}
            />
          </LabelFieldPair>
        )} */}

        <AddAttributeWrapper
          rule={rule}
          attributeConfig={attributeConfig}
          operatorConfig={operatorConfig}
          projectConfig={projectConfig}
        />

        <div className="product-tag-container digit-tag-container">
          {rule.products?.map((product) => (
            product?.value && product?.quantity ? (
              <Chip
                key={product.key}
                text={product?.name}
                onClick={() => handleRemoveProduct(product)}
                className="multiselectdropdown-tag"
                hideClose={false}
              />
            ) : null
          ))}
        </div>

        <Button
          variation="secondary"
          className="add-product-btn hover"
          label={t(I18N_KEYS.PAGES.CAMPAIGN_ADD_PRODUCTS_BUTTON_TEXT)}
          title={t(I18N_KEYS.PAGES.CAMPAIGN_ADD_PRODUCTS_BUTTON_TEXT)}
          icon="AppRegistration"
          onClick={() => setShowModal(true)}
        />
      </Card>

      {showModal && (
        <PopUp
          className="campaign-product-wrapper"
          type="default"
          heading={t(I18N_KEYS.PAGES.CAMPAIGN_PRODUCTS_MODAL_HEADER_TEXT)}
          onOverlayClick={() => setShowModal(false)}
          onClose={() => setShowModal(false)}
          footerChildren={[
            <Button
              key="confirm"
              type="button"
              size="large"
              variation="primary"
              label={t(I18N_KEYS.PAGES.CAMPAIGN_PRODUCTS_MODAL_SUBMIT_TEXT)}
              title={t(I18N_KEYS.PAGES.CAMPAIGN_PRODUCTS_MODAL_SUBMIT_TEXT)}
              onClick={confirmResources}
            />,
          ]}
        >
          <AddProducts
            stref={prodRef}
            selectedDelivery={rule}
            confirmResources={confirmResources}
            selectedProducts={rule?.products || []}
            projectConfig={projectConfig}
          />
        </PopUp>
      )}

      {showToast &&
        createPortal(
          <div className="add-delivery-resource-toast">
            <Toast type="error" label={t(showToast.label)} onClose={closeToast} />
          </div>,
          document.body
        )}
    </>
  );
});

const AddDeliveryRuleWrapper = React.memo(({
  projectConfig,
  attributeConfig,
  operatorConfig,
  deliveryTypeConfig
}) => {
  const {
    activeDeliveryRules,
    activeDelivery,
    addRule,
    removeRule,
    updateDeliveryTypeForEachDelivery,
    campaignData,
  } = useDeliveryRules();
  const { t } = useTranslation();

  // Filter deliveryTypeConfig based on current projectType
  const filteredDeliveryTypeConfig = useMemo(() => {
    if (!deliveryTypeConfig || !Array.isArray(deliveryTypeConfig)) {
      return [];
    }

    const currentProjectType = projectConfig?.code;

    // If no projectType is set, return all delivery types
    if (!currentProjectType) {
      return deliveryTypeConfig;
    }

    // Filter delivery types that include the current projectType in their projectTypes array
    return deliveryTypeConfig.filter((deliveryType) => {
      // If deliveryType has no projectTypes array, include it by default
      if (!deliveryType.projectTypes || !Array.isArray(deliveryType.projectTypes)) {
        return true;
      }
      // Check if current projectType is in the projectTypes array
      return deliveryType.projectTypes.includes(currentProjectType);
    });
  }, [deliveryTypeConfig, projectConfig?.code]);

  // Determine radio options based on delivery number and observationStrategy
  // If observationStrategy is DOT1:
  //   - First delivery in each cycle: show only DIRECT option
  //   - 2nd delivery onwards: show only INDIRECT option
  // If observationStrategy is NOT DOT1:
  //   - All deliveries: show only DIRECT option
  const radioDeliveryTypeOptions = useMemo(() => {
    const isFirstDelivery = activeDelivery?.deliveryIndex === "1" ||
      activeDelivery?.deliveryIndex === 1 ||
      activeDelivery?.deliveryNumber === 1 ||
      activeDelivery?.key === 1;

    const observationStrategy = projectConfig?.observationStrategy || "DOT1";
    const isDOT1 = observationStrategy === "DOT1";

    // Find DIRECT and INDIRECT options from filtered config
    const directOption = filteredDeliveryTypeConfig?.find(opt => opt.code === "DIRECT");
    const indirectOption = filteredDeliveryTypeConfig?.find(opt => opt.code === "INDIRECT");

    // A delivery that represents a delivery strategy is always DIRECT, whatever its position -
    // the observation strategy describes a sequence of doses, which does not apply here. Offering
    // INDIRECT would also let the selection fall back to it, since this list is what the selected
    // value is resolved against.
    if (activeDelivery?.deliveryMethod) {
      return directOption ? [directOption] : [];
    }

    if (isDOT1) {
      // For DOT1: First delivery = DIRECT only, 2nd+ delivery = INDIRECT only
      if (isFirstDelivery) {
        return directOption ? [directOption] : [];
      } else {
        return indirectOption ? [indirectOption] : [];
      }
    } else {
      // For non-DOT1: All deliveries = DIRECT only
      return directOption ? [directOption] : [];
    }
  }, [
    activeDelivery?.deliveryIndex,
    activeDelivery?.deliveryNumber,
    activeDelivery?.key,
    activeDelivery?.deliveryMethod,
    filteredDeliveryTypeConfig,
    projectConfig?.observationStrategy,
  ]);

  const handleAddRule = useCallback(() => {
    addRule();
  }, [addRule]);

  const handleRemoveRule = useCallback((ruleKey) => {
    removeRule(ruleKey);
  }, [removeRule]);

  const handleDeliveryTypeChange = useCallback((value) => {
    updateDeliveryTypeForEachDelivery(value?.code);
  }, [updateDeliveryTypeForEachDelivery]);

  const selectedDeliveryType = useMemo(() =>
    radioDeliveryTypeOptions?.find(item => item.code === (activeDelivery?.deliveryType || activeDelivery?.deliveryStrategy)) ||
    radioDeliveryTypeOptions?.[0] // default to first option
  , [radioDeliveryTypeOptions, activeDelivery?.deliveryType, activeDelivery?.deliveryStrategy]);

  // Calculate if we can add more rules
  const canAddMore = useMemo(() => {
    if (projectConfig?.projectType === "IRS-mz") {
      const selectedStructureCodes = campaignData
        ?.flatMap(cycle => cycle?.deliveries?.flatMap(delivery =>
          delivery?.deliveryRules?.flatMap(rule =>
            rule?.attributes?.map(attribute => attribute?.value)
          )
        )) || [];
      return selectedStructureCodes.length < 4;
    }

    return !projectConfig?.deliveryAddDisable;
  }, [projectConfig, activeDeliveryRules.length, campaignData]);

  if (!attributeConfig || !operatorConfig) {
    return <Loader page variant="PageLoader" />;
  }
return (
    <>
     {radioDeliveryTypeOptions && radioDeliveryTypeOptions?.length > 0 && (
        <Card className="delivery-type-container" style={{marginBottom:"1.5rem"}}>
          <LabelFieldPair style={{ marginTop: "1.5rem", marginBottom: "1.5rem" }} className="delivery-type-radio">
            <div className="deliveryType-labelfield">
              <span className="bold">{t(I18N_KEYS.PAGES.HCM_DELIVERY_TYPE)}</span>
            </div>
            <RadioButtons
              options={radioDeliveryTypeOptions}
              selectedOption={selectedDeliveryType}
              optionsKey="code"
              value={selectedDeliveryType?.code}
              onSelect={handleDeliveryTypeChange}
              t={t}
              disabled={false}
            />
          </LabelFieldPair>
        </Card>
      )}
      <Card className="delivery-conditions-wrapper" type="secondary">
        {activeDeliveryRules.map((rule) => (
          <AddDeliveryRule
            key={rule.ruleKey}
            rule={rule}
            attributeConfig={attributeConfig}
            operatorConfig={operatorConfig}
            deliveryTypeConfig={deliveryTypeConfig}
            projectConfig={projectConfig}
            canDelete={activeDeliveryRules.length > 1}
            onDelete={() => handleRemoveRule(rule.ruleKey)}
          />
        ))}

        {canAddMore && (
          <Button
            variation="secondary"
            label={t(I18N_KEYS.PAGES.CAMPAIGN_ADD_MORE_DELIVERY_BUTTON)}
            title={t(I18N_KEYS.PAGES.CAMPAIGN_ADD_MORE_DELIVERY_BUTTON)}
            className="add-rule-btn hover"
            icon="AddIcon"
            onClick={handleAddRule}
          />
        )}
      </Card>
    </>
  );
});

export default AddDeliveryRuleWrapper;