import React, { Fragment, useEffect, useState, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useDispatch, useSelector } from "react-redux";
import { handleShowAddFieldPopup, initializeConfig, addField } from "./redux/remoteConfigSlice";
import { getFieldMaster } from "./redux/fieldMasterSlice";
import { getFieldPanelMaster } from "./redux/fieldPanelPropertiesSlice";
import { fetchLocalization, setLocalizationData, updateLocalizationEntry } from "./redux/localizationSlice";
import { Button, Dropdown, LabelFieldPair, Loader, PopUp, Tag, TextBlock, TextInput, Toast } from "@egovernments/digit-ui-components";
import IntermediateWrapper from "./IntermediateWrapper";
import { useCustomT, useCustomTranslate, useFieldDataLabel } from "./hooks/useCustomT";
import fullParentConfig from "./configs/fullParentConfig.json";
import { getPageFromConfig } from "./utils/configUtils";
import { getFieldTypeFromMasterData, getFieldTypeFromMasterData2, getFieldTypeOptionFromMasterData, getFieldValueByPath, isOutsideLimits, evaluateGroupExpression, isPanelItemEnabledForField, withoutFooterButtonTypes, toSentenceCase} from "./helpers";
import { I18N_KEYS } from "../../../utils/i18nKeyConstants";

// Helper function to check if a value is empty (null, undefined, empty string, or empty array)
const isValueEmpty = (value) => {
  if (value === null || value === undefined) return true;
  if (typeof value === "string" && value.trim() === "") return true;
  if (Array.isArray(value) && value.length === 0) return true;
  return false;
};

// Helper function to get localized value from localization data
const getLocalizedValue = (code, localizationData, currentLocale) => {
  if (!code || !localizationData || !Array.isArray(localizationData)) return "";
  const entry = localizationData.find((item) => item.code === code);
  if (!entry) return "";
  const locale = currentLocale || "en_IN";
  return entry[locale] || "";
};

// Helper function to check if localized value is empty
// Returns true if: code is missing/empty, entry doesn't exist, or localized value is empty
const isLocalizedValueEmpty = (code, localizationData, currentLocale) => {
  // If code itself is empty/missing, consider it as empty localization
  if (!code || (typeof code === "string" && !(code !== ""))) {
    return true;
  }
  const value = getLocalizedValue(code, localizationData, currentLocale);
  const isEmpty = isValueEmpty(value);
  return isEmpty;
};

const AppConfigurationWrapper = ({ flow = "REGISTRATION-DELIVERY", flowName, pageName = "beneficiaryLocation", campaignNumber, viewMode }) => {
  const tenantId = Digit.ULBService.getCurrentTenantId();
  const { t } = useTranslation();
  const customTranslate = useCustomTranslate();
  const mdmsContext = window.globalConfigs?.getConfig("MDMS_V2_CONTEXT_PATH") || "mdms-v2";
  const MODULE_CONSTANTS = "HCM-ADMIN-CONSOLE";
  const dispatch = useDispatch();
  const sessionLocale = Digit?.SessionStorage.get("locale") || Digit?.SessionStorage.get("initData")?.selectedLanguage;
  const searchParams = new URLSearchParams(location.search);
  const currentModule = searchParams.get("flow");

  // Generate unique localeModule based on flow, pageName, and campaignNumber
  // Format: hcm-{flow}-{pageName}-{campaignNumber}
  const localeModule = `hcm-${currentModule?.toLowerCase()?.replace(/_/g, "")}-${campaignNumber}`;
  const [newFieldType, setNewFieldType] = useState(null);
  const [isLoadingPageConfig, setIsLoadingPageConfig] = useState(true);
  const [pageConfigError, setPageConfigError] = useState(null);
  const [isUpdating, setIsUpdating] = useState(false);
  const [showToast, setShowToast] = useState(null);
  const previousLocaleModuleRef = useRef(null);

  // Redux selectors
  const { currentData, showAddFieldPopup, responseData, pageType } = useSelector((state) => state.remoteConfig);
  const { status: localizationStatus, data: localizationData, currentLocale } = useSelector((state) => state.localization);
  const { byName: fieldTypeMaster } = useSelector((state) => state.fieldTypeMaster);
  const { byName: panelProperties } = useSelector((state) => state.fieldPanelMaster);

  // Get panel configuration for validation
  const panelConfig = panelProperties?.drawerPanelConfig || {};

  // Close side panel when Add Field popup opens
  useEffect(() => {
    if (showAddFieldPopup) {
      window.__appConfig_closeSidePanel?.();
    }
  }, [showAddFieldPopup]);

  // Helper to close popup and re-open the panel that was active before the popup opened
  const closeAddFieldPopup = useCallback(() => {
    dispatch(handleShowAddFieldPopup(null));
    setNewFieldType(null);
    const restorePanel = window.__appConfig_prevPanel || "flows";
    window.__appConfig_prevPanel = null;
    window.__appConfig_openSidePanel?.(restorePanel);
  }, [dispatch]);

  // Allow FullConfigWrapper's Form Elements panel to open this popup with a pre-selected field type
  useEffect(() => {
    window.__appConfig_openAddFieldPopup = (fieldTypeMasterItem) => {
      window.__appConfig_prevPanel = "formelements";
      dispatch(handleShowAddFieldPopup({ fromFormElements: true }));
      if (fieldTypeMasterItem) {
        setNewFieldType({
          field: {
            ...fieldTypeMasterItem,
            name: fieldTypeMasterItem.type,
            code: t(`${fieldTypeMasterItem.category}.${fieldTypeMasterItem.type}`),
          },
        });
      }
    };
    return () => {
      delete window.__appConfig_openAddFieldPopup;
    };
  }, [dispatch, t]);

  // Validation function to check ALL fields for mandatory conditional field errors
  const checkAllFieldsValidation = useCallback(() => {
    const errors = [];
    const fieldTypeMasterData = fieldTypeMaster?.fieldTypeMappingConfig || [];

    // Helper: translate field label with fallback to raw fieldName if translation is missing
    const translateFieldLabel = (field) => {
      const code = field?.label || field?.fieldName;
      const translated = customTranslate(code || "");
      return translated || field?.fieldName || code || "Unknown Field";
    };

    // Helper function to recursively collect all fields from nested template structures
    const collectAllFields = (node, collectedFields = []) => {
      if (!node) return collectedFields;

      // Handle arrays
      if (Array.isArray(node)) {
        node.forEach((item) => collectAllFields(item, collectedFields));
        return collectedFields;
      }

      // Handle objects
      if (typeof node === "object") {
        // If this node looks like a field (has fieldName or format), add it
        if (node.fieldName || node.format) {
          collectedFields.push(node);
        }

        // Recursively search in child, children, primaryAction, secondaryAction
        if (node.child) collectAllFields(node.child, collectedFields);
        if (node.children) collectAllFields(node.children, collectedFields);
        if (node.primaryAction) collectAllFields(node.primaryAction, collectedFields);
        if (node.secondaryAction) collectAllFields(node.secondaryAction, collectedFields);

        // Also search in fields array (for cards)
        if (node.fields && Array.isArray(node.fields)) {
          node.fields.forEach((field) => collectAllFields(field, collectedFields));
        }
      }

      return collectedFields;
    };

    // Get all fields from currentData (including nested fields for templates)
    const allFields = [];
    const isTemplate = currentData?.type === "template";

    if (currentData?.body) {
      if (isTemplate) {
        // For templates, recursively collect all nested fields
        collectAllFields(currentData.body, allFields);
      } else {
        // For non-templates, use simple collection
        currentData.body.forEach((card) => {
          if (card?.fields) {
            card.fields.forEach((field) => {
              allFields.push(field);
            });
          }
        });
      }
    }
    if (currentData?.footer) {
      if (isTemplate) {
        collectAllFields(currentData.footer, allFields);
      } else {
        currentData.footer.forEach((field) => {
          allFields.push(field);
        });
      }
    }

    // Check each field against panel config
    allFields.forEach((field) => {

         // Skip validation for hidden fields
      if (field.hidden === true) {
        return; // Skip to next field in allFields.forEach
      }
      // Get the field type for this field
      const fieldType = getFieldTypeOptionFromMasterData(field, fieldTypeMasterData)?.type;

      // Check all tabs in panel config
      Object.keys(panelConfig).forEach((tabKey) => {
        const tabProperties = panelConfig[tabKey] || [];

        tabProperties.forEach((panelItem) => {
          // Check if this panel item is visible for this field type
          // First check if field type is in visibilityEnabledFor (or if no restrictions)
          const isFieldTypeVisible =
            !panelItem?.visibilityEnabledFor ||
            panelItem.visibilityEnabledFor.length === 0 ||
            panelItem.visibilityEnabledFor.includes(fieldType);

          // Field must be visible for this field type, field must not be hidden, and the property
          // must not be one the config has scoped to other fields by name
          const isVisible = isFieldTypeVisible && field.hidden !== true && isPanelItemEnabledForField(panelItem, field?.fieldName);
          if (!isVisible) {
            return;
          }          // Validation for mandatory localisable fields
          // Check if field has isMandatory: true and localized value is empty
          else {
            if (
              panelItem.isMandatory === true &&
              panelItem.fieldType === "text" &&
              panelItem.isLocalisable !== false
            ) {
              const bindTo = panelItem.bindTo;
              const fieldValue = field?.[bindTo];

              // Check if localized value is empty
              if (isLocalizedValueEmpty(fieldValue, localizationData, currentLocale)) {
                errors.push({
                  fieldLabel: field?.label || field?.fieldName || "Unknown Field",
                  panelLabel: panelItem.label,
                  message: `VALIDATION_MANDATORY_FIELD_LOCALIZED_EMPTY`,
                  messageParams: {
                    fieldName: translateFieldLabel(field),
                    propertyName: t(Digit.Utils.locale.getTransformedLocale(`FIELD_DRAWER_LABEL_${panelItem?.label}`))
                  },
                  tab: tabKey,
                });
              }
            }

            // Check toggle fields with isMandatory: true and conditionalField
            if (
              panelItem.fieldType === "toggle" &&
              panelItem.isMandatory === true &&
              Array.isArray(panelItem.conditionalField) &&
              panelItem.conditionalField.length > 0
            ) {
              const bindTo = panelItem.bindTo;
              const isHiddenField = bindTo === "hidden" || bindTo.includes(".hidden");

              // Get the current toggle value from the field
              let currentToggleValue = field?.[bindTo];
              // For hidden fields, the toggle value is inverted
              if (isHiddenField) {
                currentToggleValue = !currentToggleValue;
              }
              currentToggleValue = Boolean(currentToggleValue);

              // Get conditional fields that match the current toggle state
              const activeConditionalFields = panelItem.conditionalField.filter(
                (cField) => cField.condition === currentToggleValue
              );

              // If there are active conditional fields, check if at least one has a value
              if (activeConditionalFields.length > 0) {
                const hasAtLeastOneValue = activeConditionalFields.some((cField) => {
                  if (!cField.bindTo) return false;
                  const value = field?.[cField.bindTo];
                  return !isValueEmpty(value);
                });

                if (!hasAtLeastOneValue) {
                  // Get field labels for error message
                  const fieldLabels = activeConditionalFields
                    .map((cField) => cField.label || cField.bindTo)
                    .filter(Boolean)
                    .join(", ");

                  errors.push({
                    fieldLabel: field?.label || field?.fieldName || "Unknown Field",
                    panelLabel: panelItem.label,
                    message: `VALIDATION_MANDATORY_CONDITIONAL_FIELD_REQUIRED_${panelItem.label}`,
                    messageParams: { fields: fieldLabels },
                    tab: tabKey,
                  });
                }
              }
            }

            // Validation for toggle fields with showFieldOnToggle: true
            // Validates that when toggle is ON, conditional fields have proper values
            if (
              panelItem.fieldType === "toggle" &&
              panelItem.showFieldOnToggle === true &&
              Array.isArray(panelItem.conditionalField) &&
              panelItem.conditionalField.length > 0
            ) {
              const toggleBindTo = panelItem.bindTo;
              const fieldValue = field?.[toggleBindTo];

              // Determine if toggle is ON:
              // - Value is exactly true (boolean)
              // - Value is a truthy string
              // - Value is a truthy number (for cases like scanLimit where value might be a number)
              const isToggleOn = fieldValue === true ||
                (typeof fieldValue === "string" && fieldValue.trim() !== "") ||
                (typeof fieldValue === "number" && !isNaN(fieldValue));

              // Skip validation if toggle is OFF (false, undefined, null, empty string, 0)
              if (!isToggleOn && fieldValue !== 0) {
                // Toggle is OFF, no validation needed
              } else {
                // Toggle is ON - validate all conditional fields

                // Get conditional fields that appear when toggle is ON (condition: true or no condition specified)
                const activeConditionalFields = panelItem.conditionalField.filter(
                  (cField) => cField.condition === true || cField.condition === undefined
                );

                // Group conditional fields by their bindTo property
                const fieldsByBindTo = {};
                activeConditionalFields.forEach((cField) => {
                  if (!cField.bindTo) return;
                  if (!fieldsByBindTo[cField.bindTo]) {
                    fieldsByBindTo[cField.bindTo] = [];
                  }
                  fieldsByBindTo[cField.bindTo].push(cField);
                });

                // Validate each group of fields with the same bindTo
                Object.entries(fieldsByBindTo).forEach(([bindTo, fieldsGroup]) => {
                  const conditionalValue = field?.[bindTo];
                  const isMatchingBindTo = bindTo === toggleBindTo;

                  if (isMatchingBindTo) {
                    // Same bindTo as parent toggle - value should NOT be just boolean true
                    if (fieldValue === true) {
                      errors.push({
                        fieldLabel: field?.label || field?.fieldName || "Unknown Field",
                        panelLabel: panelItem.label,
                        message: `VALIDATION_TOGGLE_VALUE_REQUIRED`,
                        // toggleName is the switch that was turned on, fieldName the field it sits
                        // on. Named the same way everywhere, so one message reads the same wherever
                        // it comes from.
                        messageParams: {
                          toggleName: t(Digit.Utils.locale.getTransformedLocale(`FIELD_DRAWER_LABEL_${panelItem.label}`)) || panelItem.label,
                          fieldName: translateFieldLabel(field)
                        },
                        tab: tabKey,
                      });
                    } else if (typeof fieldValue === "string" && fieldValue.trim() !== "") {
                      // Value exists - check if ANY field in the group allows non-localized values
                      const hasNonLocalisableField = fieldsGroup.some((f) => f.isLocalisable === false);

                      // If any field in the group is non-localisable, skip localization check
                      if (!hasNonLocalisableField) {
                        // All fields require localization - check if localized value exists
                        if (isLocalizedValueEmpty(fieldValue, localizationData, currentLocale)) {
                          errors.push({
                            fieldLabel: field?.label || field?.fieldName || "Unknown Field",
                            panelLabel: panelItem.label,
                            message: `VALIDATION_TOGGLE_LOCALIZED_VALUE_EMPTY`,
                            messageParams: {
                              toggleName: t(Digit.Utils.locale.getTransformedLocale(`FIELD_DRAWER_LABEL_${panelItem.label}`)) || panelItem.label,
                              fieldName: translateFieldLabel(field)
                            },
                            tab: tabKey,
                          });
                        }
                      }
                    }
                  } else {
                    // Different bindTo than parent toggle - validate conditional field has value
                    if (isValueEmpty(conditionalValue)) {
                      errors.push({
                        fieldLabel: field?.label || field?.fieldName || "Unknown Field",
                        panelLabel: panelItem.label,
                        message: `VALIDATION_CONDITIONAL_FIELD_REQUIRED`,
                        messageParams: {
                          toggleName: t(Digit.Utils.locale.getTransformedLocale(`FIELD_DRAWER_LABEL_${panelItem.label}`)) || panelItem.label,
                          fieldName: fieldsGroup.map((f) => t(f.label) || f.bindTo).join(" / ")
                        },
                        tab: tabKey,
                      });
                    } else if (typeof conditionalValue === "string" && conditionalValue.trim() !== "" && panelItem.label !== "isMdms") {
                      // Value exists - check if ANY field in the group allows non-localized values
                      const hasNonLocalisableField = fieldsGroup.some((f) => f.isLocalisable === false);

                      // If any field in the group is non-localisable, skip localization check
                      if (!hasNonLocalisableField) {
                        // All fields require localization - check if localized value exists
                        if (isLocalizedValueEmpty(conditionalValue, localizationData, currentLocale)) {
                          errors.push({
                            fieldLabel: field?.label || field?.fieldName || "Unknown Field",
                            panelLabel: panelItem.label,
                            message: `VALIDATION_CONDITIONAL_FIELD_LOCALIZED_EMPTY`,
                            messageParams: {
                              toggleName: t(Digit.Utils.locale.getTransformedLocale(`FIELD_DRAWER_LABEL_${panelItem.label}`)) || panelItem.label,
                              fieldName: fieldsGroup.map((f) => t(f.label) || f.bindTo).join(" / ")
                            },
                            tab: tabKey,
                          });
                        }
                      }
                    }
                  }
                });
              }
            }

            // Validation for labelPairList fields - at least one field must be selected
            if (panelItem.fieldType === "labelPairList") {
              const labelPairData = field?.data;

              // Check if data is empty, undefined, null, or an empty array
              if (!labelPairData || !Array.isArray(labelPairData) || labelPairData.length === 0 && !field.hidden) {
                errors.push({
                  fieldLabel: field?.label || field?.fieldName || "Unknown Field",
                  panelLabel: panelItem.label,
                  message: "AT_LEAST_ONE_FIELD_MUST_BE_SELECTED",
                  // Names the card the user has to go and fix. A page can hold several label pair
                  // lists, so without it the message is the same for all of them.
                  messageParams: {
                    fieldName: translateFieldLabel(field)
                  },
                  tab: tabKey,
                });
              }
            }

            // A number property can set its own limits in the master through min/max, together
            // with the message to show when they are broken (e.g. a popup timer's minutes, 0 - 4).
            // The panel keeps whatever is typed and flags it under the box, so this is what stops
            // an out-of-range value from being saved. Limits and message are configured as a pair,
            // the same way validationExpression and validationMessage are below, so a property
            // that sets no limits of its own is left alone. A property the panel is not showing
            // is not checked, so a switched-off group or conditional field cannot block the save.
            const isShownConditional = (cField) => cField?.condition === Boolean(getFieldValueByPath(field, panelItem.bindTo));
            const isGroupShown =
              !(panelItem.showFieldOnToggle && panelItem.bindTo) ||
              Boolean(getFieldValueByPath(field, panelItem.bindTo, panelItem.defaultValue || ""));
            [panelItem, ...(isGroupShown ? panelItem.children || [] : []), ...(panelItem.conditionalField || []).filter(isShownConditional)]
              .filter((property) => property?.validationMessage && (property?.min !== undefined || property?.max !== undefined))
              .forEach((property) => {
                if (!isOutsideLimits(getFieldValueByPath(field, property.bindTo), property.min, property.max)) return;
                errors.push({
                  fieldLabel: field?.label || field?.fieldName || "Unknown Field",
                  panelLabel: property.label,
                  message: property.validationMessage,
                  tab: tabKey,
                });
              });

            // Validation for group fields with validationExpression (min/max, minLength/maxLength range checks).
            // A group switched off keeps whatever was last typed, so it is skipped here the same way
            // the panel stops showing its message - otherwise a timer turned off would still block the save.
            if (isGroupShown && panelItem.fieldType === "group" && panelItem.validationExpression && panelItem.validationMessage) {
              // Parse the validation expression to get the field paths
              // Examples: "lengthRange.minLength <= lengthRange.maxLength", "range.min <= range.max"
              // Supports various spacing: "a<=b", "a <= b", "a  <=  b"
              const expression = panelItem.validationExpression;
              const match = expression.match(/^([\w.]+)\s*(<=|>=|<|>|==|!=)\s*([\w.]+)$/);

              if (match) {
                const [, leftPath, operator, rightPath] = match;

                // Get values from field using the paths
                const getNestedValue = (obj, path) => {
                  return path.split('.').reduce((current, key) => current?.[key], obj);
                };

                const leftValue = getNestedValue(field, leftPath);
                const rightValue = getNestedValue(field, rightPath);

                // Only validate if both values are defined (not null/undefined)
                // This allows users to leave fields empty
                if (leftValue !== null && leftValue !== undefined && leftValue !== "" &&
                    rightValue !== null && rightValue !== undefined && rightValue !== "") {
                  const leftNum = Number(leftValue);
                  const rightNum = Number(rightValue);

                  // Check if both are valid numbers
                  if (!isNaN(leftNum) && !isNaN(rightNum)) {
                    let isValid = false;

                    switch (operator) {
                      case "<=":
                        isValid = leftNum <= rightNum;
                        break;
                      case ">=":
                        isValid = leftNum >= rightNum;
                        break;
                      case "<":
                        isValid = leftNum < rightNum;
                        break;
                      case ">":
                        isValid = leftNum > rightNum;
                        break;
                      default:
                        isValid = true;
                    }

                    if (!isValid) {
                      errors.push({
                        fieldLabel: field?.label || field?.fieldName || "Unknown Field",
                        panelLabel: panelItem.label,
                        message: panelItem.validationMessage,
                        messageParams: {
                          fieldName: translateFieldLabel(field),
                          propertyName: t(Digit.Utils.locale.getTransformedLocale(`FIELD_DRAWER_LABEL_${panelItem?.label}`))
                        },
                        tab: tabKey,
                      });
                    }
                  }
                }
              } else {
                // Anything the simple pattern above cannot read - an expression with arithmetic,
                // say "popupTimer.minutes * 60 + popupTimer.seconds >= 30" - is handed to the same
                // evaluator the side panel uses, so a rule shown in red there also stops the save.
                if (!evaluateGroupExpression(field, expression)) {
                  errors.push({
                    fieldLabel: field?.label || field?.fieldName || "Unknown Field",
                    panelLabel: panelItem.label,
                    message: panelItem.validationMessage,
                    messageParams: {
                      fieldName: translateFieldLabel(field),
                      propertyName: t(Digit.Utils.locale.getTransformedLocale(`FIELD_DRAWER_LABEL_${panelItem?.label}`)),
                    },
                    tab: tabKey,
                  });
                }
              }
            }

            // Special validation for isMdms toggle field
            // Check if isMdms is enabled and validate schemaCode or dropDownOptions accordingly
            if (panelItem.bindTo === "isMdms" && panelItem.fieldType === "toggle") {
              const isMdmsEnabled = field?.isMdms === true;

              if (isMdmsEnabled) {
                // When isMdms is ON, schemaCode must be selected
                if (isValueEmpty(field?.schemaCode)) {
                  errors.push({
                    fieldLabel: field?.label || field?.fieldName || "Unknown Field",
                    panelLabel: panelItem.label,
                    message: "VALIDATION_SCHEMA_CODE_REQUIRED",
                    messageParams: {
                      fieldName: translateFieldLabel(field)
                    },
                    tab: tabKey,
                  });
                }
              } else {
                // When isMdms is OFF, dropDownOptions must be present and valid
                const dropDownOptions = field?.dropDownOptions;

                if (isValueEmpty(dropDownOptions)) {
                  // dropDownOptions is null, undefined, or empty array
                  errors.push({
                    fieldLabel: field?.label || field?.fieldName || "Unknown Field",
                    panelLabel: panelItem.label,
                    message: "VALIDATION_DROPDOWN_OPTIONS_REQUIRED",
                    messageParams: {
                      fieldName: translateFieldLabel(field)
                    },
                    tab: tabKey,
                  });
                } else if (Array.isArray(dropDownOptions)) {
                  // Check if any option has empty name (localization code)
                  const hasEmptyName = dropDownOptions.some(
                    (option) => !option?.name || (typeof option.name === "string" && option.name.trim() === "")
                  );

                  if (hasEmptyName) {
                    errors.push({
                      fieldLabel: field?.label || field?.fieldName || "Unknown Field",
                      panelLabel: panelItem.label,
                      message: "VALIDATION_DROPDOWN_OPTION_NAME_REQUIRED",
                      messageParams: {
                        fieldName: translateFieldLabel(field)
                      },
                      tab: tabKey,
                    });
                  } else {
                    // Check if any option has empty/missing name code or empty localized value
                    const hasEmptyLocalizedName = dropDownOptions.some(
                      (option) => isLocalizedValueEmpty(option?.name, localizationData, currentLocale)
                    );

                    if (hasEmptyLocalizedName) {
                      errors.push({
                        fieldLabel: field?.label || field?.fieldName || "Unknown Field",
                        panelLabel: panelItem.label,
                        message: "VALIDATION_DROPDOWN_OPTION_LABEL_EMPTY",
                        messageParams: {
                          fieldName: translateFieldLabel(field)
                        },
                        tab: tabKey,
                      });
                    }
                  }
                }
              }
            }

            // Validation for prefixText - max 5 characters
            if (panelItem.bindTo === "prefixText") {
              const maxPrefixLength = 5;
              if (field?.prefixText && typeof field.prefixText === "string" && field.prefixText.length > maxPrefixLength) {
                errors.push({
                  fieldLabel: field?.label || field?.fieldName || "Unknown Field",
                  panelLabel: panelItem.label,
                  message: "VALIDATION_PREFIX_TEXT_MAX_LENGTH",
                  messageParams: {
                    fieldName: translateFieldLabel(field),
                    maxLength: maxPrefixLength
                  },
                  tab: tabKey,
                });
              }
            }

            // Validation for suffixText - max 5 characters
            if (panelItem.bindTo === "suffixText") {
              const maxSuffixLength = 5;
              if (field?.suffixText && typeof field.suffixText === "string" && field.suffixText.length > maxSuffixLength) {
                errors.push({
                  fieldLabel: field?.label || field?.fieldName || "Unknown Field",
                  panelLabel: panelItem.label,
                  message: "VALIDATION_SUFFIX_TEXT_MAX_LENGTH",
                  messageParams: {
                    fieldName: translateFieldLabel(field),
                    maxLength: maxSuffixLength
                  },
                  tab: tabKey,
                });
              }
            }
          }
        });
      });

      // Validation for popup config fields
      const popupConfig = field?.properties?.popupConfig;
      if (popupConfig) {
        const fieldLabel = translateFieldLabel(field);

        // Validate popup title - check if localized value is empty
        if (popupConfig.title) {
          if (isLocalizedValueEmpty(popupConfig.title, localizationData, currentLocale)) {
            errors.push({
              fieldLabel: fieldLabel,
              message: "VALIDATION_POPUP_TITLE_EMPTY",
              messageParams: {
                fieldName: fieldLabel
              },
            });
          }
        }

        // Validate footer action labels - check if localized value is empty
        if (Array.isArray(popupConfig.footerActions)) {
          popupConfig.footerActions.forEach((footerAction, footerIndex) => {
            if (footerAction.label && isLocalizedValueEmpty(footerAction.label, localizationData, currentLocale)) {
              errors.push({
                fieldLabel: fieldLabel,
                message: "VALIDATION_POPUP_FOOTER_LABEL_EMPTY",
                messageParams: {
                  fieldName: fieldLabel,
                  index: footerIndex + 1
                },
              });
            }
          });
        }

        // Validate popup body fields
        const popupConfigBody = popupConfig.body;
        if (Array.isArray(popupConfigBody)) {
          const configurableFormats = ["dropdown", "dropdownTemplate", "select", "selectionCard", "radioList", "table", "labelPairList"];

          popupConfigBody.forEach((popupField, popupIndex) => {
            const popupFieldLabel = popupField?.label || popupField?.fieldName || `Popup Field ${popupIndex + 1}`;

            // Check if body item label localized value is empty
            if (popupField.label && isLocalizedValueEmpty(popupField.label, localizationData, currentLocale)) {
              errors.push({
                fieldLabel: fieldLabel,
                popupFieldLabel: popupFieldLabel,
                message: "VALIDATION_POPUP_BODY_LABEL_EMPTY",
                messageParams: {
                  fieldName: fieldLabel,
                  popupField: popupFieldLabel
                },
              });
            }

            // Only validate configurable formats for options/data
            if (!popupField?.format || !configurableFormats.includes(popupField.format)) {
              return;
            }

            const isMdmsEnabled = popupField?.isMdms === true;

            if (isMdmsEnabled) {
              // When isMdms is ON, schemaCode must be selected
              if (isValueEmpty(popupField?.schemaCode)) {
                errors.push({
                  fieldLabel: fieldLabel,
                  popupFieldLabel: popupFieldLabel,
                  message: "VALIDATION_POPUP_SCHEMA_CODE_REQUIRED",
                  messageParams: {
                    fieldName: fieldLabel,
                    popupField: popupFieldLabel
                  },
                });
              }
            } else {
              // When isMdms is OFF, check for valid static options
              // For dropdown/dropdownTemplate/select/selectionCard - check enums or dropDownOptions
              if (["dropdown", "dropdownTemplate", "select", "selectionCard"].includes(popupField.format)) {
                // Check if enums is a dynamic function string (e.g., "{{fn:getUniqueComplaintTypes(contextData)}}")
                // If so, skip validation as options are populated at runtime
                const isDynamicEnums = popupField?.enums && typeof popupField.enums === "string";

                if (!isDynamicEnums) {
                  const hasValidEnums = popupField?.enums && Array.isArray(popupField.enums) && popupField.enums.length > 0;
                  const hasValidDropdownOptions = popupField?.dropDownOptions && Array.isArray(popupField.dropDownOptions) && popupField.dropDownOptions.length > 0;
                  const hasValidSchemaCode = popupField?.schemaCode && typeof popupField.schemaCode === "string" && popupField.schemaCode.trim().length > 0;

                  if (!hasValidEnums && !hasValidDropdownOptions && !hasValidSchemaCode) {
                    errors.push({
                      fieldLabel: fieldLabel,
                      popupFieldLabel: popupFieldLabel,
                      message: "VALIDATION_POPUP_DROPDOWN_OPTIONS_REQUIRED",
                      messageParams: {
                        fieldName: fieldLabel,
                        popupField: popupFieldLabel
                      },
                    });
                  } else if (hasValidEnums) {
                    // Check if any active enum has empty/missing name code or empty localized value
                    const hasEmptyLocalizedName = popupField.enums.some(
                      (option) => option?.isActive !== false && isLocalizedValueEmpty(option?.name, localizationData, currentLocale)
                    );

                    if (hasEmptyLocalizedName) {
                      errors.push({
                        fieldLabel: fieldLabel,
                        popupFieldLabel: popupFieldLabel,
                        message: "VALIDATION_POPUP_OPTION_LOCALIZED_VALUE_EMPTY",
                        messageParams: {
                          fieldName: fieldLabel,
                          popupField: popupFieldLabel
                        },
                      });
                    }
                  }
                }
              }

              // For radioList - check data array
              if (popupField.format === "radioList") {
                const hasValidData = popupField?.data && Array.isArray(popupField.data) && popupField.data.length > 0;

                if (!hasValidData) {
                  errors.push({
                    fieldLabel: fieldLabel,
                    popupFieldLabel: popupFieldLabel,
                    message: "VALIDATION_POPUP_RADIO_OPTIONS_REQUIRED",
                    messageParams: {
                      fieldName: fieldLabel,
                      popupField: popupFieldLabel
                    },
                  });
                } else {
                  // Check if any active radio option has empty/missing name code or empty localized value
                  const hasEmptyLocalizedName = popupField.data.some(
                    (option) => option?.isActive !== false && isLocalizedValueEmpty(option?.name, localizationData, currentLocale)
                  );

                  if (hasEmptyLocalizedName) {
                    errors.push({
                      fieldLabel: fieldLabel,
                      popupFieldLabel: popupFieldLabel,
                      message: "VALIDATION_POPUP_OPTION_LOCALIZED_VALUE_EMPTY",
                      messageParams: {
                        fieldName: fieldLabel,
                        popupField: popupFieldLabel
                      },
                    });
                  }
                }
              }

              // For table - check columns array and localized headers
              if (popupField.format === "table") {
                const columns = popupField?.data?.columns;
                const hasValidColumns = columns && Array.isArray(columns) && columns.length > 0;

                if (!hasValidColumns) {
                  errors.push({
                    fieldLabel: fieldLabel,
                    popupFieldLabel: popupFieldLabel,
                    message: "VALIDATION_POPUP_TABLE_COLUMNS_REQUIRED",
                    messageParams: {
                      fieldName: fieldLabel,
                      popupField: popupFieldLabel
                    },
                  });
                } else {
                  // Check if any active column has empty/missing header code or empty localized header value
                  const hasEmptyLocalizedHeader = columns.some(
                    (column) => column?.isActive !== false && isLocalizedValueEmpty(column.header, localizationData, currentLocale)
                  );

                  if (hasEmptyLocalizedHeader) {
                    errors.push({
                      fieldLabel: fieldLabel,
                      popupFieldLabel: popupFieldLabel,
                      message: "VALIDATION_POPUP_TABLE_COLUMN_HEADER_EMPTY",
                      messageParams: {
                        fieldName: fieldLabel,
                        popupField: popupFieldLabel
                      },
                    });
                  }
                }
              }

              // For labelPairList - check if localized labels are empty
              if (popupField.format === "labelPairList") {
                const data = popupField?.data;

                if (Array.isArray(data) && data.length > 0) {
                  // Check if any active item has empty/missing key code or empty localized label value
                  const hasEmptyLocalizedLabel = data.some(
                    (item) => item?.isActive !== false && isLocalizedValueEmpty(item.key, localizationData, currentLocale)
                  );

                  if (hasEmptyLocalizedLabel) {
                    errors.push({
                      fieldLabel: fieldLabel,
                      popupFieldLabel: popupFieldLabel,
                      message: "VALIDATION_POPUP_LABEL_PAIR_VALUE_EMPTY",
                      messageParams: {
                        fieldName: fieldLabel,
                        popupField: popupFieldLabel
                      },
                    });
                  }
                }
              }
            }
          });
        }
      }

      // Additional validation for fields with direct table/labelPairList data structures
      // These are edited via drawer panel items with fieldType "table" or "labelPairList"
      const fieldLabel = field?.label || field?.fieldName || "Unknown Field";

      // Validate table columns (field.data.columns) - for fields that directly have table structure
      if (field?.data?.columns && Array.isArray(field.data.columns) && field.data.columns.length > 0) {
        const hasEmptyLocalizedHeader = field.data.columns.some(
          (column) => column?.isActive !== false && isLocalizedValueEmpty(column.header, localizationData, currentLocale)
        );

        if (hasEmptyLocalizedHeader) {
          errors.push({
            fieldLabel: fieldLabel,
            message: "VALIDATION_TABLE_COLUMN_HEADER_EMPTY",
            messageParams: {
              fieldName: fieldLabel
            },
          });
        }
      }

      // Validate labelPairList data (field.data with key property) - for fields that directly have labelPairList structure
      if (field?.data && Array.isArray(field.data) && field.data.length > 0) {
        // Check if this is a labelPairList structure (items have key property)
        const hasKeyProperty = field.data.some((item) => item?.key !== undefined);
        if (hasKeyProperty) {
          const hasEmptyLocalizedLabel = field.data.some(
            (item) => item?.isActive !== false && isLocalizedValueEmpty(item.key, localizationData, currentLocale)
          );

          if (hasEmptyLocalizedLabel) {
            errors.push({
              fieldLabel: fieldLabel,
              message: "VALIDATION_LABEL_PAIR_VALUE_EMPTY",
              messageParams: {
                fieldName: fieldLabel
              },
            });
          }
        }
      }
    });

    // Every screen needs a CTA: if it defines buttons at all, at least one must stay visible.
    // Screens that legitimately carry no button are left alone.
    const buttons = allFields.filter((field) => field?.format === "button");
    if (buttons.length > 0 && buttons.every((button) => button?.hidden === true)) {
      errors.push({
        fieldLabel: "",
        message: "AT_LEAST_ONE_BUTTON_REQUIRED",
      });
    }

    return errors;
  }, [currentData, panelConfig, fieldTypeMaster, localizationData, currentLocale]);

  // Expose validation function via window object (always available)
  useEffect(() => {
    window.__appConfig_hasValidationErrors = () => {
      const errors = checkAllFieldsValidation();
      return errors.length > 0 ? errors : null;
    };

    return () => {
      delete window.__appConfig_hasValidationErrors;
    };
  }, [checkAllFieldsValidation]);

  // Call hook at top level - always called, never conditionally
  const fieldDataLabel = useFieldDataLabel(newFieldType?.label);

  // Handle MDMS update when next button is clicked
  const handleUpdateMDMS = async () => {
    if (!responseData || !currentData) {
      console.error("Missing responseData or currentData for MDMS update");
      return;
    }

    try {
      setIsUpdating(true);

      // Transform and filter localization data to match API format
      // Allow empty string messages to be upserted (for cleared values)
      const transformedLocalizationData = localizationData
        .filter((item) => {
          const code = item?.code;
          const message = item?.[currentLocale];
          // Only require valid code; allow empty string messages
          return typeof code === "string" && code.trim() !== "" && typeof message === "string";
        })
        .map((item) => ({
          code: item.code,
          // Replace empty string messages with a space character (API may not accept empty strings)
          message: item[currentLocale] === "" ? " " : item[currentLocale],
          module: localeModule,
          locale: currentLocale,
        }));

      // Upsert localization data if there are valid entries
      if (transformedLocalizationData.length > 0) {
        try {
          await Digit.CustomService.getResponse({
            url: "/localization/messages/v1/_upsert",
            body: {
              tenantId: tenantId,
              messages: transformedLocalizationData,
            },
          });
        } catch (locError) {
          console.error("Error upserting localization:", locError);
          // Continue with MDMS update even if localization fails
        }
      }

      // Prepare the payload - use responseData structure but replace data with currentData
      const updatePayload = {
        Mdms: {
          id: responseData.id,
          tenantId: responseData.tenantId,
          schemaCode: responseData.schemaCode,
          uniqueIdentifier: responseData.uniqueIdentifier,
          // Saved without the button type the store added on load, so the page keeps its own shape
          data: withoutFooterButtonTypes(currentData),
          isActive: responseData.isActive,
          auditDetails: responseData.auditDetails,
        },
      };

      // Make the update call
      const response = await Digit.CustomService.getResponse({
        url: `/${mdmsContext}/v2/_update/${MODULE_CONSTANTS}.TransformedFormConfig`,
        body: updatePayload,
      });

      // if (response) {
      // Show success message
      // setShowToast({ key: "success", label: "CONFIGURATION_UPDATED_SUCCESSFULLY" });
      // }
    } catch (error) {
      console.error("Error updating MDMS:", error);
      setShowToast({ key: "error", label: "CONFIGURATION_UPDATE_FAILED" });
    } finally {
      setIsUpdating(false);
    }
  };

  // Handle adding new field
  const handleAddNewField = () => {
    // Guard on the entered text, matching the Add button. newFieldType.label is a
    // localisation code that survives clearing the box, so it cannot stand in for
    // "a label was given".
    if (!fieldDataLabel?.trim() || !newFieldType?.label || !newFieldType?.field) {
      return; // Validation: ensure required fields are present
    }

    // Create the new field object based on the selected field type - using fixed key 'fieldTypeMappingConfig'
    const selectedFieldType = fieldTypeMaster?.fieldTypeMappingConfig?.find((field) => field.type === newFieldType.field.type);

    const newFieldData = {
      type: newFieldType.field.type,
      format: newFieldType.field.format,
      label: newFieldType.label, // This should be the localization code
      required: false,
      active: true,
      order: (currentData?.body?.[0]?.fields?.length || 0) + 1,
      jsonPath: `field_${Date.now()}`,
      fieldName: `${newFieldType.fieldName}_${(currentData?.body?.[0]?.fields?.length || 0) + 1}`, // Generate a unique fieldName
      ...selectedFieldType?.metadata, // Include any metadata from field type
    };

    // Dispatch the addField action - using cardIndex 0 since there's only one card
    dispatch(
      addField({
        cardIndex: 0,
        fieldData: newFieldData,
      })
    );

    // Close the popup, reset state, and re-open flow panel
    closeAddFieldPopup();
  };
  useEffect(() => {
    const fetchPageConfig = async () => {
      try {
        setIsLoadingPageConfig(true);
        setPageConfigError(null);

        // Clean up page name - if it contains a dot, take only the part after the dot
        // e.g., "HOUSEHOLD.beneficiaryLocation" -> "beneficiaryLocation"
        const cleanedPageName = pageName?.includes(".") ? pageName.split(".").pop() : pageName;

        // Fetch page configuration from MDMS
        const response = await Digit.CustomService.getResponse({
          url: `/${mdmsContext}/v2/_search`,
          body: {
            MdmsCriteria: {
              tenantId: tenantId,
              schemaCode: `${MODULE_CONSTANTS}.TransformedFormConfig`,
              filters: {
                flow: flow,
                project: campaignNumber,
                page: cleanedPageName,
                module: currentModule,
              },
              limit: 1000,
              isActive: true,
            },
          },
        });

        if (response?.mdms && response.mdms.length > 0) {
          const pageConfig = response.mdms[0].data;
          const responseData = response.mdms[0]; // Store full MDMS response for updates
          // Seeded configs can mark a field required without carrying an error
          // message; the mandatory-error-message validation then blocks every
          // navigation away from a page the user never touched. Give such fields
          // a deterministic localization code here — the default message itself
          // is seeded in an effect below, after the localization fetch (which
          // replaces the data array wholesale) has landed.
          if (pageConfig?.type !== "template" && Array.isArray(pageConfig?.body)) {
            pageConfig.body.forEach((card, cardIndex) => {
              (card?.fields || []).forEach((field, fieldIndex) => {
                if (field?.required === true && (!field.errorMessage || field.errorMessage === "")) {
                  // field.label is already a unique localization code per field;
                  // fieldName can repeat across checklist items, which would make
                  // one field's message edits bleed into its siblings.
                  const base =
                    field.label ||
                    `${cleanedPageName || "PAGE"}_${field.fieldName || field.jsonPath || "FIELD"}_${cardIndex}_${fieldIndex}`;
                  field.errorMessage = `${String(base).replace(/[^a-zA-Z0-9]+/g, "_").toUpperCase()}_REQUIRED_ERROR`;
                }
              });
            });
          }
          // Initialize config with the fetched data
          dispatch(initializeConfig({ pageConfig, responseData }));
        } else {
          setPageConfigError(t(I18N_KEYS.APP_CONFIGURATION.APP_CONFIG_NO_PAGE_CONFIG_FOUND));
          console.error("No page configuration found for:", { flow, pageName, campaignNumber });
        }
      } catch (err) {
        console.error("Error fetching page config:", err);
        setPageConfigError(t(I18N_KEYS.APP_CONFIGURATION.APP_CONFIG_FAILED_TO_FETCH_PAGE_CONFIG));
      } finally {
        setIsLoadingPageConfig(false);
      }
    };

    if (flow && pageName && campaignNumber) {
      fetchPageConfig();
    }

    // Fetch field master if specified
    dispatch(
      getFieldMaster({
        tenantId,
        moduleName: MODULE_CONSTANTS,
        name: "FieldTypeMappingConfig",
        mdmsContext: mdmsContext,
        limit: 10000,
      })
    );

    // Fetch field panel master
    dispatch(
      getFieldPanelMaster({
        tenantId,
        moduleName: MODULE_CONSTANTS,
        name: "FieldPropertiesPanelConfig",
        mdmsContext: mdmsContext,
        limit: 10000,
      })
    );

    // Refetch the campaign localization when the module changes and when the language does. The
    // effect already re-runs on a language switch - sessionLocale is one of its dependencies - but
    // this guard only compared the module, so both dispatches below were skipped and the preview
    // stayed in the previous language while the rest of the screen switched. Each entry holds only
    // the locale it was fetched for, so a new language needs a new fetch, not a lookup.
    const localeCacheKey = `${localeModule}-${sessionLocale}`;
    if (localeModule && previousLocaleModuleRef.current !== localeCacheKey) {
      previousLocaleModuleRef.current = localeCacheKey;

      dispatch(
        fetchLocalization({
          tenantId,
          localeModule,
          currentLocale: sessionLocale,
        })
      );

      // Set localization context data
      dispatch(
        setLocalizationData({
          localisationData: localizationData,
          currentLocale: sessionLocale,
          localeModule,
        })
      );
    }
  }, [dispatch, flow, pageName, campaignNumber, localeModule, tenantId, mdmsContext, sessionLocale]);

  // Seed the default message for the error-message codes backfilled above
  // (suffix _REQUIRED_ERROR). Runs on localization data so it re-applies after
  // fetchLocalization replaces the array; scoped to backfilled codes so it never
  // overwrites a message the user authored under a pre-existing code.
  useEffect(() => {
    if (!currentData || localizationStatus === "loading") return;
    const locale = currentLocale || sessionLocale || "en_IN";
    // The default text is config-driven: the drawer's Error message input
    // publishes its suggested text via innerLabel in FieldPropertiesPanelConfig,
    // so the seeded message matches the placeholder users see in the drawer.
    let defaultMessage = "";
    Object.values(panelConfig || {}).some((tabProperties) =>
      (tabProperties || []).some((panelItem) => {
        const cField = Array.isArray(panelItem?.conditionalField)
          ? panelItem.conditionalField.find((c) => c?.bindTo === "errorMessage" && c?.innerLabel)
          : null;
        if (!cField) return false;
        const translated = t(cField.innerLabel);
        defaultMessage = translated && translated !== cField.innerLabel ? translated : "Field is required";
        return true;
      })
    );
    if (!defaultMessage) return; // panel config not loaded yet — effect re-runs when it lands
    const seedDefaultErrorMessage = (field) => {
      if (
        field?.required === true &&
        typeof field?.errorMessage === "string" &&
        field.errorMessage.endsWith("_REQUIRED_ERROR") &&
        isLocalizedValueEmpty(field.errorMessage, localizationData, locale)
      ) {
        dispatch(updateLocalizationEntry({ code: field.errorMessage, locale, message: defaultMessage }));
      }
    };
    if (currentData?.type !== "template" && Array.isArray(currentData?.body)) {
      currentData.body.forEach((card) => (card?.fields || []).forEach(seedDefaultErrorMessage));
    }
  }, [currentData, localizationData, localizationStatus, currentLocale, sessionLocale, panelConfig, t, dispatch]);

  // Auto-close toast after 10 seconds
  useEffect(() => {
    if (showToast) {
      const timer = setTimeout(() => setShowToast(null), 10000);
      return () => clearTimeout(timer);
    }
  }, [showToast]);

  // Expose showToast function via window object for child components
  useEffect(() => {
    window.__appConfig_showToast = (toastData) => {
      setShowToast(toastData);
    };

    return () => {
      delete window.__appConfig_showToast;
    };
  }, []);

  if (isLoadingPageConfig || !currentData || (localeModule && localizationStatus === "loading") || isUpdating) {
    return <Loader />;
  }

  if (pageConfigError) {
    return (
      <div style={{ display: "flex", justifyContent: "center", alignItems: "center", height: "50vh", flexDirection: "column" }}>
        <h3 style={{ color: "#d32f2f" }}>{t(I18N_KEYS.APP_CONFIGURATION.APP_CONFIG_ERROR_LOADING_CONFIGURATION)}</h3>
        <p>{pageConfigError}</p>
      </div>
    );
  }

  const handleFieldChange = (value) => {
    // Generate unique localization code: campaignNumber_flow_pageName_uuid
    const locVal = newFieldType?.label ? newFieldType?.label : `${campaignNumber}_${flow}_${pageName}_${crypto.randomUUID()}`.toUpperCase();

    dispatch(
      updateLocalizationEntry({
        code: locVal,
        locale: currentLocale || "en_IN",
        message: toSentenceCase(value),
      })
    );
    // Replace spaces with underscores and convert to lowercase
    const sanitizedValue = value?.replace(/\s+/g, '_')?.toLowerCase();
    const fieldName = `${sanitizedValue}_${campaignNumber}_${pageName}`.replaceAll(".", "_").toLowerCase();
    setNewFieldType((prev) => ({
      ...prev,
      label: locVal,
      fieldName: fieldName,
    }));
  };
  return (
    <React.Fragment>
      <IntermediateWrapper onNext={viewMode ? null : handleUpdateMDMS} isUpdating={isUpdating} pageType={currentData?.type} viewMode={viewMode} />
      {showAddFieldPopup && !viewMode && (
        <PopUp
          className="app-config-add-field-popup"
          type={"default"}
          heading={t(I18N_KEYS.APP_CONFIGURATION.ADD_FIELD)}
          onOverlayClick={closeAddFieldPopup}
          onClose={closeAddFieldPopup}
          style={{
            height: "auto",
            width: "32rem",
          }}
        >
          <>
            <LabelFieldPair removeMargin={true}>
              <span style={{ fontWeight: "600", width: "33%" }}>
                {t(I18N_KEYS.APP_CONFIGURATION.FIELD_LABEL)} <span style={{ color: "red" }}>*</span>
              </span>
              <TextInput
                name="fieldLabel"
                value={fieldDataLabel}
                placeholder={t(I18N_KEYS.APP_CONFIGURATION.ENTER_FIELD_LABEL)}
                onChange={(event) => handleFieldChange(event.target.value)}
              />
            </LabelFieldPair>

            <LabelFieldPair removeMargin={true}>
              <span style={{ fontWeight: "600", width: "33%" }}>
                {t(I18N_KEYS.APP_CONFIGURATION.FIELD_TYPE)} <span style={{ color: "red" }}>*</span>
              </span>
              <Dropdown
                className="app-config-pop-dropdown"
                option={(() => {
                  const filteredOptions = fieldTypeMaster?.fieldTypeMappingConfig?.filter((item) => {
                    // Always filter out dynamic types
                    if (item?.metadata?.type === "dynamic") return false;
                    // Filter out template types only for forms (pageType === "object")
                    if (pageType === "object" && item?.metadata?.type === "template") return false;
                    return true;
                  }) || [];

                  const basicOptions = filteredOptions.filter((item) => item?.category === "basic");
                  const advancedOptions = filteredOptions.filter((item) => item?.category === "advanced");

                  return [
                    {
                      name: t(I18N_KEYS.APP_CONFIGURATION.FIELD_CATEGORY_BASIC),
                      code: "basic",
                      options: basicOptions.map((item) => ({ ...item, name: item.type, code: t(`${item.category}.${item.type}`) })),
                    },
                    {
                      name: t(I18N_KEYS.APP_CONFIGURATION.FIELD_CATEGORY_ADVANCED),
                      code: "advanced",
                      options: advancedOptions.map((item) => ({ ...item, name: item.type, code: t(`${item.category}.${item.type}`) })),
                    },
                  ].filter((group) => group.options.length > 0);
                })()}
                optionKey="name"
                variant="nesteddropdown"
                selected={newFieldType?.field || null}
                select={(value) => {
                  // Update the newdata state with the selected value from the dropdown
                  const updatedData = { ...newFieldType, field: value };
                  setNewFieldType(updatedData);
                }}
                placeholder={t(I18N_KEYS.APP_CONFIGURATION.SELECT_FIELD_TYPE)}
                t={t}
                isSearchable={true}
                optionCardStyles={{ maxHeight: "20vh" }}
              />
            </LabelFieldPair>

            <div style={{ display: "flex", gap: "1rem", justifyContent: "flex-end", marginTop: "1rem" }}>
              <Button
                type="button"
                size="medium"
                variation="secondary"
                label={t(I18N_KEYS.COMMON.CANCEL)}
                title={t(I18N_KEYS.COMMON.CANCEL)}
                onClick={closeAddFieldPopup}
              />
              <Button
                type="button"
                size="medium"
                variation="primary"
                label={t(I18N_KEYS.APP_CONFIGURATION.ADD)}
                title={t(I18N_KEYS.APP_CONFIGURATION.ADD)}
                // Validate the text in the box, not newFieldType.label - that holds a
                // localisation code which is generated on the first keystroke and
                // stays truthy after the label is cleared, leaving Add enabled.
                isDisabled={!fieldDataLabel?.trim() || !newFieldType?.field}
                onClick={handleAddNewField}
                id={"save-add-field-popup"}
              />
            </div>
          </>
        </PopUp>
      )}
      {/* Portal to body: this component mounts inside the preview area, whose
          overflow-hidden/auto scroll containers clip fixed descendants — inline the
          toast was cut off at the canvas edge */}
      {showToast &&
        createPortal(
          <Toast type={showToast?.key === "error" ? "error" : "success"} label={t(showToast?.label)} onClose={() => setShowToast(null)} />,
          document.body
        )}
    </React.Fragment>
  );
};

export default AppConfigurationWrapper;