import React, { Fragment, useMemo, useState, useCallback, useRef, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useSelector, useDispatch } from "react-redux";
import { useSearchParams } from "react-router-dom";
import { AlertCard, FieldV1, Switch, TextBlock, Tag, Divider, MultiSelectDropdown, RadioButtons, Loader,HeaderComponent,Card,SVG } from "@egovernments/digit-ui-components";
import { updateSelectedField, hideField } from "./redux/remoteConfigSlice";
import { updateLocalizationEntry } from "./redux/localizationSlice";
import { useCustomT, useCustomTranslate } from "./hooks/useCustomT";
import {
  getFieldTypeFromMasterData,
  getFieldValueByPath,
  getFieldTypeFromMasterData2,
  getFieldTypeOptionFromMasterData,
  isPanelItemEnabledForField,
  isPanelItemEnabledForFieldData,
  toSentenceCase,
  withoutEmojis,
  isOutsideLimits,
  evaluateGroupExpression,
} from "./helpers";
import { TextInput, Button } from "@egovernments/digit-ui-components";
import { activateOnKey } from "../../../utils";
import NewDependentFieldWrapper from "./NewDependentFieldWrapper";
import { getLabelFieldPairConfig } from "./redux/labelFieldPairSlice";
import ConsoleTooltip from "../../../components/ConsoleToolTip";
import PopupConfigEditor from "./PopUpConfigEditor";
import { I18N_KEYS } from "../../../utils/i18nKeyConstants";

// Utility functions for date conversion
const convertEpochToDateString = (epoch) => {
  if (!epoch) return "";
  const date = new Date(epoch);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

const convertDateStringToEpoch = (dateString) => {
  if (!dateString) return null;
  return new Date(dateString).getTime();
};

// Helper function to check if a value is empty (null, undefined, empty string, or empty array)
const isValueEmpty = (value) => {
  if (value === null || value === undefined) return true;
  if (typeof value === "string" && value.trim() === "") return true;
  if (Array.isArray(value) && value.length === 0) return true;
  return false;
};

const RenderField = React.memo(({ panelItem, selectedField, onFieldChange, fieldType, isGroupChild = false, viewMode }) => {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const { currentLocale } = useSelector((state) => state.localization);
  const { byName: fieldTypeMaster } = useSelector((state) => state.fieldTypeMaster);
  const { pageType, currentData } = useSelector((state) => state.remoteConfig);
  // Campaign type from the URL (for example POLIO or INT-CAMP).
  // The label pair list uses it to show only the fields for this campaign type.
  const [searchParams] = useSearchParams();
  const campaignProjectType = searchParams.get("projectType");

  // Hoisted hooks from switch cases to avoid hooks-in-conditionals violation
  const labelFieldPairState = useSelector((state) => state?.labelFieldPair);
  const fieldTypeDropdownRef = useRef(null);
  const labelPairListRef = useRef(null);
  const [showTooltip, setShowTooltip] = useState(false);

  // Local state for immediate UI feedback
  const [localValue, setLocalValue] = useState("");
  // Local state for toggles to control UI without forcing Redux writes
  const [localToggle, setLocalToggle] = useState(false);

  const debounceTimerRef = useRef(null);
  // Ref to always have latest local value (prevents stale closure in blur handler)
  const localValueRef = useRef("");
  // Ref to track if user is actively editing (prevents useEffect from overwriting local value)
  const isEditingRef = useRef(false);

  // Ref to track latest selectedField for use in debounced callbacks (prevents stale closures)
  const selectedFieldRef = useRef(selectedField);
  useEffect(() => {
    selectedFieldRef.current = selectedField;
  }, [selectedField]);

  // Memoized getFieldValue to avoid recreating on every render
  const getFieldValue = useCallback(() => {
    const bindTo = panelItem.bindTo;
    return getFieldValueByPath(selectedField, bindTo, panelItem.defaultValue || "");
  }, [selectedField, panelItem.bindTo, panelItem.defaultValue]);

  // The app renders the country code from prefixText (it has no
  // showCountryCodeDropdown), so a seeded "+91" means the code IS shown —
  // the toggle must read ON even when the flag was never written.
  const hasCountryCodePrefix = panelItem.bindTo === "showCountryCodeDropdown" && Boolean(selectedField?.prefixText);

  // Keep local toggle in sync when selectedField changes from outside
  useEffect(() => {
    setLocalToggle(Boolean(getFieldValue()) || hasCountryCodePrefix);
  }, [getFieldValue, hasCountryCodePrefix]);

  // Check if field should be visible based on field type
  const isFieldVisible = useCallback(() => {
    // If this is a child of a group, always show it (group handles its own visibility)
    if (isGroupChild) {
      return true;
    }
    // If visibilityEnabledFor is empty, the field is always visible
    if (!panelItem?.visibilityEnabledFor || panelItem.visibilityEnabledFor.length === 0) {
      return true;
    }
    // Check if current field type matches any of the enabled types
    return panelItem.visibilityEnabledFor.includes(fieldType);
  }, [isGroupChild, panelItem?.visibilityEnabledFor, fieldType]);

  // Get localized field value for text fields
  const fieldValue = getFieldValue();
  const localizedFieldValue = useCustomT(fieldValue);

  // Hoisted useCallback for table column visibility toggle
  const columns = selectedField?.data?.columns || [];
  const visibleColumnsCount = useMemo(() =>
    columns.filter((col) => col.isActive !== false).length,
    [columns]
  );

  const handleColumnVisibilityToggle = useCallback(
    (columnIndex, toggleValue) => {
      const currentColumns = selectedFieldRef.current?.data?.columns || [];
      const currentVisibleCount = currentColumns.filter((col) => col.isActive !== false).length;

      // Toggle ON means visible (hidden: false)
      // Toggle OFF means hidden (hidden: true)
      const hiddenValue = !Boolean(toggleValue);

      // Prevent hiding if this is the last visible column
      if (hiddenValue && currentVisibleCount === 1) {
        if (window.__appConfig_showToast && typeof window.__appConfig_showToast === "function") {
          window.__appConfig_showToast({
            key: "error",
            label: t(I18N_KEYS.APP_CONFIGURATION.AT_LEAST_ONE_COLUMN_MUST_BE_VISIBLE),
          });
        }
        return;
      }

      // Create updated columns array
      const updatedColumns = currentColumns.map((col, idx) => {
        if (idx === columnIndex) {
          return { ...col, hidden: hiddenValue, isActive: !hiddenValue };
        }
        return col;
      });

      // Update the selectedField with new columns
      const updatedField = {
        ...selectedFieldRef.current,
        data: {
          ...selectedFieldRef.current?.data,
          columns: updatedColumns,
        },
      };

      onFieldChange(updatedField);
    },
    [onFieldChange, t]
  );

  // Memoized options for fieldTypeDropdown to prevent recomputation every render
  const fieldTypeDropdownOptions = useMemo(() => {
    const fieldTypeOptions = fieldTypeMaster?.fieldTypeMappingConfig || [];
    // Conversions are restricted based on the currently selected field's master entry:
    // its compatibleTypes list when configured, otherwise its data type (metadata.type),
    // so a field can never switch to a type the field worker app's data model can't store
    // (e.g. a Date of Birth field (string) cannot become a Checkbox (boolean))
    const currentFieldTypeOption = getFieldTypeOptionFromMasterData(selectedField, fieldTypeOptions);
    const currentDataType = currentFieldTypeOption?.metadata?.type;
    const compatibleTypes =
      Array.isArray(currentFieldTypeOption?.compatibleTypes) && currentFieldTypeOption.compatibleTypes.length > 0
        ? currentFieldTypeOption.compatibleTypes
        : null;
    const restrictByDataType = currentDataType && currentDataType !== "template" && currentDataType !== "dynamic";
    const filteredOptions = fieldTypeOptions.filter((item) => {
      // Always filter out dynamic types
      if (item?.metadata?.type === "dynamic") return false;
      // Filter out template types only for forms (pageType === "object")
      if (pageType === "object" && item?.metadata?.type === "template") return false;
      // Only offer the current type and its configured compatible types
      if (compatibleTypes) return item?.type === currentFieldTypeOption?.type || compatibleTypes.includes(item?.type);
      // Without a compatibleTypes config, fall back to matching the field's data type
      if (restrictByDataType && item?.metadata?.type !== currentDataType) return false;
      return true;
    });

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
  }, [fieldTypeMaster?.fieldTypeMappingConfig, pageType, selectedField, t]);

  // Initialize local value when field changes
  useEffect(() => {
    // Don't overwrite local value while user is actively editing
    if (isEditingRef.current) return;
    if (panelItem.fieldType === "text" || panelItem.fieldType === "textarea") {
      const newVal = localizedFieldValue || "";
      setLocalValue(newVal);
      localValueRef.current = newVal;
    } else if (panelItem.fieldType === "number") {
      const value = getFieldValue();
      const newVal = value !== undefined && value !== null && value !== "" ? value : "";
      setLocalValue(newVal);
      localValueRef.current = newVal;
    }
  }, [panelItem.fieldType, localizedFieldValue, getFieldValue]);

  // Cleanup debounce timer on unmount
  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  // Fetch labelPairConfig when field type is labelPairList
  useEffect(() => {
    if (panelItem.fieldType === "labelPairList") {
      const tenantId = Digit.ULBService.getCurrentTenantId();
      dispatch(getLabelFieldPairConfig({ tenantId }));
    }
  }, [panelItem.fieldType, dispatch]);

  // Early return AFTER all hooks to comply with React rules
  if (!isFieldVisible()) {
    return null;
  }

  // Get conditional fields to show based on toggle value
  const getConditionalFields = () => {
    // Only show conditional fields if showFieldOnToggle is enabled
    if (!panelItem?.showFieldOnToggle || !Array.isArray(panelItem?.conditionalField)) {
      return [];
    }

    const toggleValue = Boolean(getFieldValue()) || hasCountryCodePrefix;

    return panelItem.conditionalField.filter((cField) => {
      // If no condition specified, show only when toggle is true
      if (cField.condition === undefined) {
        return toggleValue;
      }
      // Show field only if its condition matches the current toggle value
      return cField.condition === toggleValue;
    });
  };

  const handleFieldChange = (value) => {
    const bindTo = panelItem.bindTo;

    // Update the field with the code (or value if no localization)
    if (bindTo.includes(".")) {
      // Handle nested properties with deep copy to avoid frozen object issues
      const keys = bindTo.split(".");
      const newField = structuredClone(selectedField);
      let current = newField;
      for (let i = 0; i < keys.length - 1; i++) {
        if (!current[keys[i]]) {
          current[keys[i]] = {};
        }
        current = current[keys[i]];
      }
      current[keys[keys.length - 1]] = value;
      onFieldChange(newField);
    } else {
      onFieldChange({ ...selectedField, [bindTo]: value });
    }
  };

  // Debounced handler for text fields with localization
  const handleFieldChangeWithLoc = useCallback(
    (code, value) => {
      const bindTo = panelItem.bindTo;

      // Clear previous timer
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }

      // Debounce the Redux dispatch
      debounceTimerRef.current = setTimeout(() => {
        // Use ref to get latest selectedField (prevents stale closure)
        const currentSelectedField = selectedFieldRef.current;
        let finalValueToSave;

        // Handle localization
        if (code) {
          // If a code is provided, update the localization entry
          dispatch(
            updateLocalizationEntry({
              code: code,
              locale: currentLocale || "en_IN",
              message: value,
            })
          );
          finalValueToSave = code; // Save the code instead of the value
        } else if (value && typeof value === "string" && value.trim() !== "") {
          // Create a unique code if no code is provided
          const timestamp = Date.now();
          const fieldName = bindTo.replace(/\./g, "_").toUpperCase();
          const uniqueCode = `FIELD_${fieldName}_${timestamp}`;

          // Update localization entry with the new code
          dispatch(
            updateLocalizationEntry({
              code: uniqueCode,
              locale: currentLocale || "en_IN",
              message: value,
            })
          );
          finalValueToSave = uniqueCode; // Save the generated code
        }

        // Update the field with the code (or value if no localization)
        if (bindTo.includes(".")) {
          // Handle nested properties with deep copy to avoid frozen object issues
          const keys = bindTo.split(".");
          const newField = structuredClone(currentSelectedField);
          let current = newField;
          for (let i = 0; i < keys.length - 1; i++) {
            if (!current[keys[i]]) {
              current[keys[i]] = {};
            }
            current = current[keys[i]];
          }
          current[keys[keys.length - 1]] = finalValueToSave;
          onFieldChange(newField);
        } else {
          onFieldChange({ ...currentSelectedField, [bindTo]: finalValueToSave });
        }
      }, 800); // 800ms debounce
    },
    [panelItem.bindTo, dispatch, currentLocale, onFieldChange]
  );

  // Debounced handler for number fields
  const handleNumberChange = useCallback(
    (value) => {
      const bindTo = panelItem.bindTo;

      // Clear previous timer
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }

      // Debounce the Redux dispatch
      debounceTimerRef.current = setTimeout(() => {
        // Use ref to get latest selectedField (prevents stale closure)
        const currentSelectedField = selectedFieldRef.current;
        if (bindTo.includes(".")) {
          // Handle nested properties with deep copy to avoid frozen object issues
          const keys = bindTo.split(".");
          const newField = structuredClone(currentSelectedField);
          let current = newField;
          for (let i = 0; i < keys.length - 1; i++) {
            if (!current[keys[i]]) {
              current[keys[i]] = {};
            }
            current = current[keys[i]];
          }
          current[keys[keys.length - 1]] = value;
          onFieldChange(newField);
        } else {
          onFieldChange({ ...currentSelectedField, [bindTo]: value });
        }
      }, 800); // 800ms debounce
    },
    [panelItem.bindTo, onFieldChange]
  );

  // Force dispatch immediately on blur (bypasses debounce)
  const handleBlur = useCallback(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }

    // Use refs for latest values (prevents stale closure when blur fires right after onChange)
    const currentLocalValue = localValueRef.current;
    const currentSelectedField = selectedFieldRef.current;
    const bindTo = panelItem.bindTo;

    // Dispatch immediately to Redux (not debounced)
    if (panelItem.fieldType === "text") {
      if (panelItem?.isLocalisable === false) {
        // Non-localizable text: save raw value directly
        if (bindTo.includes(".")) {
          const keys = bindTo.split(".");
          const newField = structuredClone(currentSelectedField);
          let current = newField;
          for (let i = 0; i < keys.length - 1; i++) {
            if (!current[keys[i]]) current[keys[i]] = {};
            current = current[keys[i]];
          }
          current[keys[keys.length - 1]] = currentLocalValue;
          onFieldChange(newField);
        } else {
          onFieldChange({ ...currentSelectedField, [bindTo]: currentLocalValue });
        }
      } else {
        // Localizable text: handle localization code
        const currentFieldValue = getFieldValueByPath(currentSelectedField, bindTo, panelItem.defaultValue || "");
        let finalValueToSave;
        if (currentFieldValue) {
          dispatch(
            updateLocalizationEntry({
              code: currentFieldValue,
              locale: currentLocale || "en_IN",
              message: currentLocalValue,
            })
          );
          finalValueToSave = currentFieldValue;
        } else if (currentLocalValue && typeof currentLocalValue === "string" && currentLocalValue.trim() !== "") {
          const timestamp = Date.now();
          const fieldName = bindTo.replace(/\./g, "_").toUpperCase();
          const uniqueCode = `FIELD_${fieldName}_${timestamp}`;
          dispatch(
            updateLocalizationEntry({
              code: uniqueCode,
              locale: currentLocale || "en_IN",
              message: currentLocalValue,
            })
          );
          finalValueToSave = uniqueCode;
        }
        if (bindTo.includes(".")) {
          const keys = bindTo.split(".");
          const newField = structuredClone(currentSelectedField);
          let current = newField;
          for (let i = 0; i < keys.length - 1; i++) {
            if (!current[keys[i]]) current[keys[i]] = {};
            current = current[keys[i]];
          }
          current[keys[keys.length - 1]] = finalValueToSave;
          onFieldChange(newField);
        } else {
          onFieldChange({ ...currentSelectedField, [bindTo]: finalValueToSave });
        }
      }
    } else if (panelItem.fieldType === "number") {
      // Number: whatever was typed is kept, including a value outside the limits. The error
      // under the box says so and the save reports it, rather than the entry being rewritten.
      const numValue = currentLocalValue === "" || currentLocalValue === null || currentLocalValue === undefined ? null : currentLocalValue;
      if (bindTo.includes(".")) {
        const keys = bindTo.split(".");
        const newField = structuredClone(currentSelectedField);
        let current = newField;
        for (let i = 0; i < keys.length - 1; i++) {
          if (!current[keys[i]]) current[keys[i]] = {};
          current = current[keys[i]];
        }
        current[keys[keys.length - 1]] = numValue;
        onFieldChange(newField);
      } else {
        onFieldChange({ ...currentSelectedField, [bindTo]: numValue });
      }
    }
    isEditingRef.current = false;
  }, [
    panelItem.fieldType,
    panelItem?.isLocalisable,
    panelItem.bindTo,
    panelItem.defaultValue,
    dispatch,
    currentLocale,
    onFieldChange,
  ]);

  const renderMainField = () => {
    switch (panelItem.fieldType) {
      case "toggle": {
        const bindTo = panelItem.bindTo;
        const isMandatory = selectedField?.mandatory === true;
        const isDisabled = viewMode || (panelItem?.disableForRequired && isMandatory);

        // A read-only field is auto-filled and can't be edited in the app (e.g. Refer
        // Beneficiary → Referred By), so a Required control is meaningless — hide it
        if (bindTo === "required" && selectedField?.readOnly === true) return null;

        const handleToggleChange = (value) => {
          const newToggleValue = Boolean(value);

          // Update local UI
          setLocalToggle(newToggleValue);
          const isHiddenField = bindTo === "hidden" || bindTo.includes(".hidden");
          const valueToSet = isHiddenField ? !newToggleValue : newToggleValue;

          let updatedField;

          // Handle nested properties with deep copy (e.g., "visibilityCondition.expression")
          if (bindTo.includes(".")) {
            const keys = bindTo.split(".");
            updatedField = structuredClone(selectedField);
            let current = updatedField;
            for (let i = 0; i < keys.length - 1; i++) {
              if (!current[keys[i]]) {
                current[keys[i]] = {};
              }
              current = current[keys[i]];
            }
            current[keys[keys.length - 1]] = valueToSet;
          } else {
            // Only update the toggle's bindTo property, do not modify conditional field values
            updatedField = {
              ...selectedField,
              [bindTo]: valueToSet,
            };
          }

          // Special handling for systemDate toggle
          if (bindTo === "systemDate" && newToggleValue === true) {
            // When systemDate is toggled ON, clear startDate and endDate
            updatedField = {
              ...updatedField,
              dateRange: {
                ...selectedField.dateRange,
                startDate: null,
                endDate: null,
              },
            };
          }

          // Special handling for isMdms toggle
          // Retain existing values in both directions - transformer will decide what to use based on isMdms
          if (bindTo === "isMdms") {
            if (newToggleValue === true) {
              // When isMdms is toggled ON, just set isMdms to true
              // Keep dropDownOptions for potential switch back
              updatedField = {
                ...updatedField,
                isMdms: true,
              };
            } else {
              // When isMdms is toggled OFF, just set isMdms to false
              // Keep schemaCode for potential switch back
              updatedField = {
                ...updatedField,
                isMdms: false,
              };
            }
          }

          // The app shows whatever prefixText holds (there is no
          // showCountryCodeDropdown on the app side): ON keeps an existing
          // code or seeds the default, OFF removes the code.
          if (bindTo === "showCountryCodeDropdown") {
            updatedField.prefixText = newToggleValue ? selectedField?.prefixText || "+91" : "";
          }

          // isGS1 and scanner regex pattern are mutually exclusive
          if (newToggleValue) {
            const resolvedBindTo = bindTo.replace("toArray.", "");
            if (resolvedBindTo === "isGS1") {
              updatedField = { ...updatedField, pattern: false };
            } else if (resolvedBindTo === "pattern") {
              updatedField = { ...updatedField, isGS1: false };
            }
          }

          onFieldChange(updatedField);
        };
        // Where options come from is an either/or choice, not an on/off state,
        // so this property replaces the switch entirely rather than sitting
        // under one.
        if (bindTo === "isMdms") {
          return (
            <OptionsSourceField
              key={`${selectedField?.id || selectedField?.key || selectedField?.label || selectedField?.fieldName || ""}-optionsSource`}
              panelItem={panelItem}
              selectedField={selectedField}
              onFieldChange={onFieldChange}
              viewMode={viewMode}
            />
          );
        }

        return (
          <>
            <div id={`digit-sidepanel-switch-wrap-${panelItem.label}`}>
              <Switch
                label={t(Digit.Utils.locale.getTransformedLocale(`FIELD_DRAWER_LABEL_${panelItem.label}`))}
                onToggle={handleToggleChange}
                isCheckedInitially={localToggle}
                shapeOnOff
                disable={isDisabled}
                isLabelFirst={true}
                className={"digit-sidepanel-switch-wrap sidepanel"}
              />
            </div>
            {/* The country code prefix offers a choice of editors rather than a
                single input, so it renders its own control in place of the
                generic conditional field list. Visibility follows the toggle
                directly: the master's per-field condition flag is not consulted,
                because that control replaces the fields it would apply to. */}
            {panelItem.bindTo === "showCountryCodeDropdown"
              ? localToggle && (
                  <CountryCodePrefixField
                    key={`${selectedField?.id || selectedField?.key || selectedField?.label || selectedField?.fieldName || ""}-countryCodePrefix`}
                    panelItem={panelItem}
                    selectedField={selectedField}
                    onFieldChange={onFieldChange}
                    viewMode={viewMode}
                  />
                )
              : getConditionalFields().map((cField, index) => (
                  <ConditionalField
                    // Key by the selected field too: without it the input survives
                    // switching fields, so its stale local value and pending
                    // debounced write land on the newly selected field. Fall back to
                    // key/label before fieldName — checklist siblings share a fieldName.
                    key={`${selectedField?.id ?? selectedField?.key ?? selectedField?.label ?? selectedField?.fieldName ?? ""}-${cField.bindTo}-${index}`}
                    cField={cField}
                    selectedField={selectedField}
                    onFieldChange={onFieldChange}
                    viewMode={viewMode}
                  />
                ))}
          </>
        );
      }

      // textarea shares the text path: FieldV1 renders a TextArea for
      // type="textarea". Without this case a textarea panel item (e.g. the
      // noResultCard description) fell through to `default: return null`,
      // leaving an empty property box with no way to edit the value.
      case "text":
      case "textarea": {
        const isMandatory = selectedField?.mandatory === true;
        const isDisabled = viewMode || (panelItem?.disableForRequired && isMandatory);
        const maxLength = panelItem.maxLength;
        return (
          <FieldV1
            type={panelItem.fieldType === "textarea" ? "textarea" : "text"}
            label={t(Digit.Utils.locale.getTransformedLocale(`FIELD_DRAWER_LABEL_${panelItem.label}`))}
            value={localValue}
            onChange={(event) => {
              isEditingRef.current = true;
              let newValue = event.target.value;
              if (maxLength && newValue.length > maxLength) return;
              // Capitalise a label as it is typed, so it reads the same as one written when the
              // field was first added. Done here rather than when the user leaves the box because
              // this input is not given a blur handler.
              if (panelItem.bindTo === "label") {
                newValue = toSentenceCase(newValue);
              }
              setLocalValue(newValue);
              localValueRef.current = newValue;
              // If isLocalisable is false, save directly without localization
              // If undefined or true, use localization
              if (panelItem?.isLocalisable === false) {
                handleFieldChange(newValue);
              } else {
                handleFieldChangeWithLoc(fieldValue, newValue);
              }
            }}
            onBlur={handleBlur}
            placeholder={t(panelItem.innerLabel) || ""}
            populators={{ fieldPairClassName: "drawer-toggle-conditional-field", ...(maxLength && { maxLength }) }}
            disabled={isDisabled}
          />
        );
      }

      case "number": {
        const isMandatory = selectedField?.mandatory === true;
        const isDisabled = viewMode || (panelItem?.disableForRequired && isMandatory);
        // Check if this is a length-related field (should not allow negative values)
        const isLengthField = panelItem.bindTo?.toLowerCase()?.includes("length");
        const isRangeField = panelItem.label?.toLowerCase()?.includes("minimum") || panelItem.label?.toLowerCase()?.includes("maximum");
        const shouldPreventNegative = isLengthField || isRangeField;

        // Read min/max from MDMS config (fully configurable, no hardcoded limits)
        const configMin = panelItem.min !== undefined ? panelItem.min : (shouldPreventNegative ? 0 : undefined);
        const configMax = panelItem.max !== undefined ? panelItem.max : undefined;
        const preventNegative = configMin !== undefined && configMin >= 0;

        // The property's own hint, replaced by its own message while the entry is outside
        // the limits it sets in the master. Both texts come from the master, so a property
        // that configures neither shows neither.
        const limitsHint = panelItem.description || "";
        const rangeError = isOutsideLimits(localValue, panelItem.min, panelItem.max) ? panelItem.validationMessage || "" : "";

        return (
          <FieldV1
            type="number"
            description={limitsHint}
            error={rangeError}
            label={t(Digit.Utils.locale.getTransformedLocale(`FIELD_DRAWER_LABEL_${panelItem.label}`))}
            value={localValue}
            onChange={(event) => {
              isEditingRef.current = true;
              const inputValue = event.target.value;
              // Allow empty string to clear the field
              if (inputValue === "" || inputValue === null || inputValue === undefined) {
                setLocalValue("");
                localValueRef.current = "";
                handleNumberChange(null);
                return;
              }

              // Validate input format - reject invalid patterns like "--1", "++1", etc.
              // Allow only valid number formats: optional single minus followed by digits
              const isValidFormat = /^-?\d+$/.test(inputValue);
              if (!isValidFormat) {
                // Clear the field for invalid format
                setLocalValue("");
                localValueRef.current = "";
                handleNumberChange(null);
                return;
              }

              const value = parseInt(inputValue, 10);
              // Only set if it's a valid number
              if (!isNaN(value)) {
                // Kept as typed, even outside the limits - the error below the box says so
                setLocalValue(value);
                localValueRef.current = value;
                handleNumberChange(value);
              } else {
                // Clear the field for NaN
                setLocalValue("");
                localValueRef.current = "";
                handleNumberChange(null);
              }
            }}
            onBlur={handleBlur}
            placeholder={t(panelItem.innerLabel) || ""}
            populators={{
              allowNegativeValues: !preventNegative,
              fieldPairClassName: "drawer-toggle-conditional-field",
              validation: {
                min: configMin,
                max: configMax,
                pattern: preventNegative ? "^\\d+$" : "^-?\\d+$",
              },
            }}
            disabled={isDisabled}
          />
        );
      }

      case "date": {
        const isMandatory = selectedField?.mandatory === true;
        const isDisabled = viewMode || (panelItem?.disableForRequired && isMandatory);

        // Check if systemDate is enabled, and if so, disable this date field
        const isSystemDateEnabled = selectedField?.systemDate === true;
        const shouldDisable = isDisabled || isSystemDateEnabled;

        return (
          <FieldV1
            type="date"
            label={t(Digit.Utils.locale.getTransformedLocale(`FIELD_DRAWER_LABEL_${panelItem.label}`))}
            value={getFieldValue() ? convertEpochToDateString(getFieldValue()) : ""}
            onChange={(event) => {
              const epochValue = convertDateStringToEpoch(event.target.value);

              // Check if this is part of dateRange (startDate or endDate)
              const isDateRangeField = panelItem.bindTo?.includes("dateRange.");

              if (isDateRangeField) {
                // Update the date field
                if (panelItem.bindTo.includes(".")) {
                  const keys = panelItem.bindTo.split(".");
                  const newField = structuredClone(selectedField);
                  let current = newField;
                  for (let i = 0; i < keys.length - 1; i++) {
                    if (!current[keys[i]]) {
                      current[keys[i]] = {};
                    }
                    current = current[keys[i]];
                  }
                  current[keys[keys.length - 1]] = epochValue;

                  // Check if both startDate and endDate are now filled
                  const hasStartDate = newField.dateRange?.startDate !== null && newField.dateRange?.startDate !== undefined;
                  const hasEndDate = newField.dateRange?.endDate !== null && newField.dateRange?.endDate !== undefined;

                  // If both date fields have values, turn off systemDate
                  if (hasStartDate && hasEndDate) {
                    newField.systemDate = false;
                  }

                  onFieldChange(newField);
                } else {
                  onFieldChange({ ...selectedField, [panelItem.bindTo]: epochValue });
                }
              } else {
                handleFieldChange(epochValue);
              }
            }}
            placeholder={t(panelItem.innerLabel) || ""}
            populators={{ fieldPairClassName: "drawer-toggle-conditional-field" }}
            disabled={shouldDisable}
          />
        );
      }

      case "group": {
        // Evaluate validation expression
        // Shared with the save check, so what shows in red here is what stops the save
        const isValid = evaluateGroupExpression(selectedField, panelItem.validationExpression);

        // A group can be switched on and off like any single property, by giving it a bindTo
        // and showFieldOnToggle in the master. Its children then appear only while it is on,
        // the same as a toggle's conditional fields. A group that declares neither keeps its
        // plain heading and always shows its children, exactly as before.
        // Until the switch is touched the group falls back to its defaultValue, so the master
        // decides whether it starts on or off - the same fallback every other property uses.
        const hasGroupToggle = Boolean(panelItem.showFieldOnToggle && panelItem.bindTo);
        const isGroupOn = hasGroupToggle
          ? Boolean(getFieldValueByPath(selectedField, panelItem.bindTo, panelItem.defaultValue || ""))
          : true;

        const handleGroupToggle = (value) => {
          const newToggleValue = Boolean(value);
          const keys = panelItem.bindTo.split(".");
          const updatedField = structuredClone(selectedField);
          let current = updatedField;
          for (let i = 0; i < keys.length - 1; i++) {
            if (!current[keys[i]] || typeof current[keys[i]] !== "object") current[keys[i]] = {};
            current = current[keys[i]];
          }
          current[keys[keys.length - 1]] = newToggleValue;
          onFieldChange(updatedField);
        };

        // Render group with children
        return (
          <>
            {hasGroupToggle ? (
              <div id={`digit-sidepanel-switch-wrap-${panelItem.label}`}>
                <Switch
                  label={t(Digit.Utils.locale.getTransformedLocale(`FIELD_DRAWER_LABEL_${panelItem.label}`))}
                  onToggle={handleGroupToggle}
                  isCheckedInitially={isGroupOn}
                  shapeOnOff
                  disable={viewMode}
                  isLabelFirst={true}
                  className={"digit-sidepanel-switch-wrap sidepanel"}
                />
              </div>
            ) : (
              <div
                className={"app-config-group-heading"}
              >
                {t(Digit.Utils.locale.getTransformedLocale(`FIELD_DRAWER_LABEL_${panelItem.label}`))}
              </div>
            )}
            <div style={{ display: isGroupOn ? "flex" : "none", flexDirection: "column", gap: "8px" }}>
              {panelItem.children?.map((childItem, index) => (
                <RenderField
                  key={`${childItem.id}-${index}`}
                  panelItem={childItem}
                  selectedField={selectedField}
                  onFieldChange={onFieldChange}
                  fieldType={fieldType}
                  isGroupChild={true}
                  viewMode={viewMode}
                />
              ))}
            </div>
            {/* Show validation message if validation fails, but not while the group is off */}
            {isGroupOn && panelItem.validationMessage && !isValid && (
              <div
                style={{
                  marginTop: "8px",
                  fontSize: "12px",
                  color: "#d32f2f",
                  fontWeight: "500",
                  display: "flex",
                  alignItems: "center",
                  gap: "4px",
                }}
              >
                <span style={{ fontSize: "14px" }}>⚠</span>
                {t(panelItem.validationMessage)}
              </div>
            )}
          </>
        );
      }

      case "fieldTypeDropdown": {
        // Using hoisted refs and state from top of component
        // Get field type options from Redux - using fixed key 'fieldTypeMappingConfig'
        const fieldTypeOptions = fieldTypeMaster?.fieldTypeMappingConfig || [];
        // Find current selected field type based on type and format
        const currentSelectedFieldType = getFieldTypeOptionFromMasterData(selectedField, fieldTypeOptions);

        // Get current field's metadata type
        const metadataType = currentSelectedFieldType?.metadata?.type;

        // Determine if field should be disabled
        const isTemplate = metadataType === "template";
        const isDynamic = metadataType === "dynamic";
        const isMandatory = selectedField?.mandatory === true;
        const isDisabled = viewMode || (panelItem?.disableForRequired && isMandatory) || isTemplate || isDynamic;

        return (
          <div
            ref={fieldTypeDropdownRef}
            className="drawer-container-tooltip"
            onMouseEnter={() => setShowTooltip(true)}
            onMouseLeave={() => setShowTooltip(false)}
          >
            {isDisabled && <span className="onhover-tooltip-text"> {t(I18N_KEYS.APP_CONFIGURATION.MANDATORY_FIELD_PROPERTIES_DISABLE_HOVER_TEXT)}</span>}
            <FieldV1
              config={{
                step: "",
              }}
              label={t(Digit.Utils.locale.getTransformedLocale(`FIELD_DRAWER_LABEL_${panelItem?.label}`))}
              onChange={(value) => {
                const isIdPopulator = value?.type === "idPopulator";

                // Check if the new field type supports isMdms (has dropdown/select capabilities)
                const newFieldFormat = value?.metadata?.format;
                const supportsDropdownOptions = ["dropdown", "select", "multiselect", "radio"].includes(newFieldFormat);

                let updatedField;

                if (isIdPopulator) {
                  // idPopulator: set MDMS specific values
                  updatedField = {
                    ...selectedField,
                    type: value?.metadata?.type,
                    format: value?.metadata?.format,
                    isMdms: true,
                    MdmsDropdown: true,
                    schemaCode: "HCM.ID_TYPE_OPTIONS_POPULATOR",
                  };
                } else if (supportsDropdownOptions) {
                  // Field type supports dropdown options - reset MDMS/dropdown related values
                  updatedField = {
                    ...selectedField,
                    type: value?.metadata?.type,
                    format: value?.metadata?.format,
                    // Reset MDMS related values
                    isMdms: false,
                    MdmsDropdown: false,
                    schemaCode: null,
                    // Reset dropdown options
                    dropDownOptions: null,
                    enums: null,
                  };
                } else {
                  // Field type doesn't support dropdown options - clear all dropdown/MDMS related values
                  updatedField = {
                    ...selectedField,
                    type: value?.metadata?.type,
                    format: value?.metadata?.format,
                    // Clear MDMS related values
                    isMdms: undefined,
                    MdmsDropdown: undefined,
                    schemaCode: undefined,
                    // Clear dropdown options
                    dropDownOptions: undefined,
                    enums: undefined,
                  };
                }

                onFieldChange(updatedField);
              }}
              placeholder={t(panelItem?.innerLabel) || ""}
              populators={{
                title: t(Digit.Utils.locale.getTransformedLocale(`FIELD_DRAWER_LABEL_${panelItem?.label}`)),
                fieldPairClassName: "drawer-toggle-conditional-field",
                options: fieldTypeDropdownOptions,
                optionsKey: "name",
                variant: "nesteddropdown",
                isSearchable: true,
                optionsCustomStyle:{maxHeight:"15vh"}
              }}
              type={"dropdown"}
              variant="nesteddropdown"
              value={currentSelectedFieldType ? { ...currentSelectedFieldType, name: currentSelectedFieldType.type, code: t(`${currentSelectedFieldType.category}.${currentSelectedFieldType.type}`) } : null}
              disabled={isDisabled}
            />
          </div>
        );
      }
      case "labelPairList": {
        // Using hoisted refs and state from top of component
        const {
          config: allLabelPairConfig = [],
          status,
          dataSource,
          error
        } = labelFieldPairState;
        // Show loading state while fetching from MDMS
        if (status === 'loading') {
          return (
            <div style={{ padding: '20px', textAlign: 'center' }}>
              <Loader />
            </div>
          );
        }

        // Don't render until we have data (either from MDMS or fallback)
        // This prevents dummy config from being applied prematurely
        const shouldRender = status === 'succeeded' || status === 'failed';

        if (!shouldRender) {
          // Still in idle state, return null to prevent rendering
          return null;
        }

        /**
         * Should this label field be shown on the current page?
         *
         * Yes, when the field's `modules` has an entry for the current module (flow)
         * whose `enabledPages` includes the current page.
         *
         * The entry can also limit the field by campaign type:
         * - `projectTypes`: show only for these campaign types.
         * - `excludeProjectTypes`: hide for these campaign types.
         * If the campaign type is not in the URL, these two limits are skipped.
         *
         * The entity-level `modules` list is not checked. Using it showed fields
         * from other modules on the same page, which caused duplicate options.
         */
        const isFieldEnabled = (field) => {
          const module = currentData?.module;
          const page = currentData?.page;
          const fieldModules = Array.isArray(field?.modules) ? field.modules : [];

          return fieldModules.some((moduleEntry) => {
            const entry = moduleEntry?.[module];
            if (!entry?.enabledPages?.includes(page)) return false;
            if (!campaignProjectType) return true;
            if (Array.isArray(entry.projectTypes) && entry.projectTypes.length > 0 && !entry.projectTypes.includes(campaignProjectType)) {
              return false;
            }
            if (Array.isArray(entry.excludeProjectTypes) && entry.excludeProjectTypes.includes(campaignProjectType)) {
              return false;
            }
            return true;
          });
        };

        // A key already saved on this page is still shown, even if the rules above hide it
        // (for example, a campaign saved before these rules). If it were hidden, closing the
        // dropdown would save the list again without that key.
        //
        // This is done only when no shown field already has that name, and only once per name.
        // The same name can exist in more than one entity (for example the Group Vaccination
        // entities), and adding every copy would show the option twice.
        const savedLabelKeys = new Set((selectedField?.data || []).map((item) => item?.key).filter(Boolean));
        const allowedLabelNames = new Set();
        allLabelPairConfig.forEach((entity) =>
          (entity.labelFields || []).forEach((field) => {
            if (isFieldEnabled(field)) allowedLabelNames.add(field?.name);
          })
        );
        const keptSavedLabelNames = new Set();
        const isKeptForSavedKey = (field) => {
          const name = field?.name;
          if (!savedLabelKeys.has(name) || allowedLabelNames.has(name) || keptSavedLabelNames.has(name)) return false;
          keptSavedLabelNames.add(name);
          return true;
        };

        const labelPairConfig = allLabelPairConfig
          .map((entity) => {
            const labelFields = (entity.labelFields || []).filter((field) => isFieldEnabled(field) || isKeptForSavedKey(field));

            return labelFields.length
              ? { ...entity, labelFields }
              : null;
          })
          .filter(Boolean);


        // Get currently selected data from selectedField.data
        const selectedData = selectedField?.data || [];

        // Create nested options structure for MultiSelectDropdown
        const nestedOptions = labelPairConfig.map((category) => ({
          code: category.entity,
          name: Digit.Utils.locale.getTransformedLocale(`LABEL_PAIR_CATEGORY_${category.entity}`),
          options: (category.labelFields || []).map((field) => ({
            ...field,
            code: `${category.entity}.${field.name}`,
            name: Digit.Utils.locale.getTransformedLocale(`LABEL_PAIR_${field.fieldKey}`),
            fieldKey: field.fieldKey,
            keyName: field.name,
            jsonPath: field.jsonPath,
          })),
        }));

        // Convert selectedField.data [{key, value}] to option objects for MultiSelectDropdown
        const selectedOptions = selectedData
          .map((item) => {
            if (!item || !item.key) return null;

            // Find the matching option from nestedOptions
            for (const category of nestedOptions) {
              const option = category.options.find((opt) => opt.keyName === item.key);
              if (option) {
                return option; // Return the actual option object
              }
            }
            return null;
          })
          .filter(Boolean);

        return (
          <>
            <div ref={labelPairListRef} className="drawer-container-tooltip label-pair-list">
              <div style={{ display: "flex" }}>
                <label>{t(Digit.Utils.locale.getTransformedLocale(`FIELD_DRAWER_LABEL_${panelItem?.label}`))}</label>
                <span className="mandatory-span">*</span>
              </div>

              <MultiSelectDropdown
                name={panelItem?.label}
                options={nestedOptions}
                optionsKey="name"
                chipsKey="name"
                disablePortal={true}
                type="multiselectdropdown"
                variant="nestedmultiselect"
                selectAllLabel={t(I18N_KEYS.COMMON.SELECT_ALL)}
                clearLabel={t(I18N_KEYS.COMMON.CLEAR_ALL)}
                config={{ isDropdownWithChip: viewMode? false : true }}
                selected={selectedOptions} // Pass actual option objects directly
                onSelect={(selectedArray) => {
                  // selectedArray = [[null, option], [null, option]]
                  // const extractedOptions =
                  //   selectedArray?.map((arr) => arr?.[1]) || [];

                  // // 🚫 BLOCK removal of last remaining item
                  // if (extractedOptions.length === 0 && selectedData.length === 1) {
                  //   if (
                  //     window.__appConfig_showToast &&
                  //     typeof window.__appConfig_showToast === "function"
                  //   ) {
                  //     window.__appConfig_showToast({
                  //       key: "error",
                  //       label: t("AT_LEAST_ONE_FIELD_MUST_BE_SELECTED"),
                  //     });
                  //   }

                  //   // 🔁 Force restore current selection
                  //   onFieldChange({
                  //     ...selectedField,
                  //     data: selectedData,
                  //   });

                  //   return;
                  // }
                }}

                onChipClose={viewMode ? null : (value) => {
                  // Filter out the removed item from selectedData
                  const updatedData = selectedData.filter((item) => item.name !== value.name);

                  // Update the field with the new data (allow empty array)
                  onFieldChange({
                    ...selectedField,
                    data: updatedData,
                  });
                }}
                onClose={(selectedArray) => {
                  // Nothing to choose from means the options could not be resolved - a flow the
                  // config does not cover, or a failed fetch. That is not the user clearing the
                  // selection, and writing the empty result back would erase the saved label
                  // pairs simply because the field was opened. Individual removal still goes
                  // through onChipClose, which is unaffected.
                  if (nestedOptions.length === 0) return;

                  const extractedOptions =
                    selectedArray?.map((arr) => arr?.[1]) || [];
                  const mappedData = extractedOptions
                    .map((item) => {
                      let option;
                      if (Array.isArray(item) && item.length >= 2) {
                        option = item[1];
                      } else if (item?.keyName && item?.jsonPath) {
                        option = item;
                      } else {
                        return null;
                      }

                      return {
                        ...option,
                        key: option.keyName,
                        value: option.jsonPath,
                      };
                    })
                    .filter(Boolean);


                  const currentStr = JSON.stringify(selectedData);
                  const newStr = JSON.stringify(mappedData);

                  if (currentStr === newStr) return;

                  // Update the field with the new data (allow empty array)
                  onFieldChange({
                    ...selectedField,
                    data: mappedData,
                  });
                }}
                disabled={viewMode || false}
                disableClearAll={true}
                t={t}
              />

              {/* Display selected fields with localization inputs */}
              {selectedData.length > 0 && (
                <div style={{ marginTop: "16px", display: "flex", flexDirection: "column", gap: "16px" }}>
                  {selectedData.map((item, index) => {
                    // Computed keys ({{fn:...}} / {{...}} expressions) are resolved at app runtime;
                    // they have no editable localisation, so skip them instead of printing the raw expression
                    if (/\{\{.*\}\}/.test(item.key)) return null;

                    // Find entity name and fieldKey for this field.
                    // Items from saved config only carry {key, value}, so fieldKey
                    // must be resolved from labelPairConfig (which is always loaded here).
                    let entityName = "";
                    let resolvedFieldKey = item.fieldKey;
                    for (const entity of labelPairConfig) {
                      const field = entity.labelFields?.find((f) => f.name === item.key);
                      if (field) {
                        entityName = entity.entity;
                        resolvedFieldKey = field.fieldKey || resolvedFieldKey;
                        break;
                      }
                    }

                    return (
                      <LocalizationInput
                        key={`${item.key}-${index}`}
                        code={item.key}
                        // item={item}
                        label={`${t(Digit.Utils.locale.getTransformedLocale(`LABEL_PAIR_CATEGORY_${entityName}`) || "ENTITY")} - ${t(Digit.Utils.locale.getTransformedLocale(`LABEL_PAIR_${resolvedFieldKey}`))}`}
                        // entityName={entityName}
                        selectedField={selectedField}
                        currentLocale={currentLocale}
                        dispatch={dispatch}
                        t={t}
                        viewMode={viewMode}
                        maxLength={panelItem.maxLength}
                      />
                    );
                  })}
                </div>
              )}
            </div>
          </>
        );
      }
      case "table": {
        // Using hoisted columns, visibleColumnsCount, and handleColumnVisibilityToggle from top of component
        return (
          <>
            <div className="drawer-container-tooltip">
              <div style={{ display: "flex", marginBottom: "12px" }}>
                <label>{t(Digit.Utils.locale.getTransformedLocale(`FIELD_DRAWER_LABEL_${panelItem?.label}`))}</label>
              </div>

              {/* Display header localization inputs for each column */}
              {columns.length > 0 && (
                <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                  {columns.map((column, index) => {
                    // Check if this is the last visible column
                    const isLastVisible = visibleColumnsCount === 1 && column.isActive !== false;

                    return (
                      <LocalizationInput
                        key={`${column.header}-${index}`}
                        code={column.header}
                        label={`${t(I18N_KEYS.COMMON.COLUMN)} ${index + 1} - ${t(column.header)}`}
                        currentLocale={currentLocale}
                        dispatch={dispatch}
                        t={t}
                        placeholder={t(I18N_KEYS.COMMON.ADD_HEADER_LOCALIZATION)}
                        column={column}
                        columnIndex={index}
                        onColumnToggle={handleColumnVisibilityToggle}
                        isLastVisible={isLastVisible}
                        viewMode={viewMode}
                        maxLength={panelItem.maxLength}
                      />
                    );
                  })}
                </div>
              )}

              {columns.length === 0 && (
                <div style={{ marginTop: "8px", fontSize: "14px", color: "#666" }}>{t(I18N_KEYS.APP_CONFIGURATION.NO_TABLE_COLUMNS_FOUND)}</div>
              )}
            </div>
          </>
        );
      }
      // A note about the selected field, for behaviour the panel cannot show as a control.
      // Read only: it has no bindTo and never writes anything to the field.
      case "infoCard":
        return (
          <AlertCard
            populators={{ name: "infocard" }}
            variant="default"
            className="cmn-help-info-card"
            label={panelItem?.label ? t(panelItem.label) : ""}
            text={panelItem?.description ? t(panelItem.description) : ""}
            style={{ margin: "0rem", width: "100%", maxWidth: "100%" }}
          />
        );

      default:
        return null;
    }
  };

  return <div className="drawer-container-tooltip">{renderMainField()}</div>;
});

const LocalizationInput = React.memo(
  ({
    code,
    label,
    currentLocale,
    dispatch,
    t,
    placeholder,
    // Optional props for table column toggle
    column = null,
    columnIndex = null,
    onColumnToggle = null,
    isLastVisible = false,
    viewMode = false,
    maxLength = null,
  }) => {
    // Get the localized value - don't fallback to code, empty string is valid
    const localizedValue = useCustomT(code);

    // Check if this is a table column input (has column data and toggle handler)
    const isTableColumn = column !== null && columnIndex !== null && onColumnToggle !== null;

    // For table columns, toggle state controls visibility of input
    // Toggle ON = visible (hidden: false)
    // Toggle OFF = hidden (hidden: true)
    const isColumnHidden = isTableColumn ? column.isActive === false : false;

    // Local state to control the toggle and prevent it from changing when disabled
    const [toggleState, setToggleState] = useState(!isColumnHidden);

    // Sync toggle state with column hidden property
    useEffect(() => {
      setToggleState(!isColumnHidden);
    }, [isColumnHidden]);

    const handleToggle = (value) => {
      // Don't allow toggling off if this is the last visible column
      if (isLastVisible) {
        return; // Don't update state, don't call handler
      }

      // Update local state
      setToggleState(value);
      // Call parent handler
      onColumnToggle(columnIndex, value);
    };

    return (
      <div
        className={isTableColumn ? "drawer-table-column-group" : ""}
        style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}
      >
        {/* Label row with toggle for table columns */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <HeaderComponent className="label">{label}</HeaderComponent>

          {/* Show toggle only for table columns */}
          {isTableColumn && (
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <Switch
                label=""
                ariaLabel={typeof label === "string" ? label : undefined}
                onToggle={handleToggle}
                disable={viewMode || isLastVisible}
                isCheckedInitially={toggleState}
                key={`toggle-${columnIndex}`}
                shapeOnOff
                isLabelFirst={true}
                className={"digit-sidepanel-switch-wrap"}
              />
            </div>
          )}
        </div>

        {/* Always render the input but hide it with CSS to maintain hook call order */}
        <div style={{ display: isColumnHidden ? "none" : "block" }}>
          <FieldV1
            value={localizedValue}
            type="text"
            placeholder={placeholder || t(I18N_KEYS.COMMON.ADD_LOCALIZATION)}
            onChange={(e) => {
              const val = e.target.value;
              if (maxLength && val.length > maxLength) return;
              // Update localization for the code
              dispatch(
                updateLocalizationEntry({
                  code: code,
                  locale: currentLocale || "en_IN",
                  message: val,
                })
              );
            }}
            populators={{
              fieldPairClassName: "drawer-toggle-conditional-field",
              ...(maxLength && { maxLength }),
            }}
            disabled={viewMode || isColumnHidden}
            withoutLabel={true}
          />
        </div>
      </div>
    );
  }
);

// Separate component for option items to avoid hooks violations
const OptionItem = React.memo(({ item, index, canDelete, cField, selectedField, onFieldChange, onDelete, viewMode }) => {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const { currentLocale } = useSelector((state) => state.localization);

  // Get translated value for display
  const translatedOptionValue = useCustomT(item.name);

  const handleChange = (e) => {
    const newValue = withoutEmojis(e.target.value);

    // Handle localization for the option name
    let localizationCode = item.name;

    if (localizationCode && typeof localizationCode === "string") {
      // Update existing localization entry
      dispatch(
        updateLocalizationEntry({
          code: localizationCode,
          locale: currentLocale || "en_IN",
          message: newValue,
        })
      );
    } else if (newValue && newValue.trim() !== "") {
      // Create new localization code
      const timestamp = Date.now();
      localizationCode = `OPTION_${item.code}_${timestamp}`;

      dispatch(
        updateLocalizationEntry({
          code: localizationCode,
          locale: currentLocale || "en_IN",
          message: newValue,
        })
      );
    }

    // Don't call onFieldChange if localizationCode is still empty (no valid name entered)
    if (!localizationCode || (typeof localizationCode === "string" && localizationCode.trim() === "")) {
      return;
    }

    // The first row is rendered before it exists in the data, so typing into it
    // has to append rather than map - otherwise the value would be dropped.
    const current = selectedField[cField.bindTo] || [];
    const updated = current.some((i) => i.code === item.code)
      ? current.map((i) => (i.code === item.code ? { ...i, name: localizationCode } : i))
      : [...current, { ...item, name: localizationCode }];
    onFieldChange({ ...selectedField, [cField.bindTo]: updated });
  };

  return (
    <div className="app-config-option-item">
      <div className="app-config-option-item-label">{`${t(
        I18N_KEYS.APP_CONFIGURATION.APPCONFIG_OPTION_LABEL,
      )} ${index + 1}`}</div>
      <div style={{ display: "flex", gap: "0.5rem",alignItems:"center",justifyContent:"center" }}>
        <TextInput
          type="text"
          value={translatedOptionValue || ""}
          placeholder={t(I18N_KEYS.APP_CONFIGURATION.OPTION_PLACEHOLDER)}
          onChange={handleChange}
          disabled={viewMode}
        />
        {/* Named after the row it removes, so a screen reader announces which option goes.
            role + tabIndex + Enter/Space is the same treatment the field rows in the panel get. */}
        {!viewMode && canDelete && (
          <div
            role="button"
            tabIndex={0}
            aria-label={`${t(I18N_KEYS.APP_CONFIGURATION.APP_CONFIG_DELETE_OPTION)} ${index + 1}`}
            style={{ cursor: "pointer" }}
            onKeyDown={activateOnKey}
            onClick={onDelete}
          >
            <SVG.DeleteOutline />
          </div>
        )}
      </div>
    </div>
  );
});

// Separate component for conditional fields to avoid hooks violations
const ConditionalField = React.memo(({ cField, selectedField, onFieldChange, viewMode }) => {
  const { t } = useTranslation();
  // The manual editor always offers a first row, even before any option exists.
  // Its identity must survive re-renders or typing would restart each keystroke.
  const placeholderOption = useMemo(() => ({ code: crypto.randomUUID(), name: "" }), []);
  const dispatch = useDispatch();
  const { currentLocale } = useSelector((state) => state.localization);

  // Check if this field should skip localization
  // If isLocalisable is false, skip localization
  // If undefined or true, use localization (unless it's a special field like prefixText/suffixText/number)
  const shouldSkipLocalization =
    cField?.isLocalisable === false || cField.bindTo === "prefixText" || cField.bindTo === "suffixText" || cField.type === "number";

  // Get the raw value (localization code) from selectedField
  const fieldValue = selectedField[cField.bindTo] || "";

  // Always call useCustomT unconditionally to avoid hooks violation
  // Then conditionally use its result
  const localizedValue = useCustomT(fieldValue);
  const translatedValue = shouldSkipLocalization ? fieldValue : localizedValue;

  // Placeholder: campaign-module localization first (where APPCONFIG_* codes
  // are seeded), then i18next — t() alone shows the raw code because these
  // codes live in the campaign locale module, not the ones i18next loads.
  const innerLabelText = useCustomT(cField.innerLabel || "");

  // Pre-fill from the panel config's defaultValue (a localization code, e.g.
  // "Field is required") when the field has no message of its own. Editing
  // still generates a per-field code, so the shared default is never mutated.
  const defaultValueText = useCustomT(cField.defaultValue || "");

  const [conditionalLocalValue, setConditionalLocalValue] = useState(
    translatedValue === true ? "" : translatedValue || defaultValueText || ""
  );
  const conditionalDebounceRef = useRef(null);
  // Ref to track if user is actively editing (prevents useEffect from overwriting local value)
  const isEditingRef = useRef(false);
  // Ref to always have latest local value (prevents stale closure in blur handler)
  const localValueRef = useRef(conditionalLocalValue);
  // Ref to always have latest selectedField (prevents stale closure in debounced callbacks)
  const selectedFieldRef = useRef(selectedField);
  // Ref to always have latest fieldValue
  const fieldValueRef = useRef(fieldValue);

  // Keep refs in sync
  useEffect(() => {
    selectedFieldRef.current = selectedField;
  }, [selectedField]);
  useEffect(() => {
    fieldValueRef.current = fieldValue;
  }, [fieldValue]);

  // Cleanup debounce timer on unmount
  useEffect(() => {
    return () => {
      if (conditionalDebounceRef.current) {
        clearTimeout(conditionalDebounceRef.current);
      }
    };
  }, []);

  useEffect(() => {
    // Don't overwrite local value while user is actively editing
    if (isEditingRef.current) return;
    const newVal = translatedValue === true ? "" : translatedValue || defaultValueText || "";
    setConditionalLocalValue(newVal);
    localValueRef.current = newVal;
  }, [translatedValue, defaultValueText]);

  const handleConditionalChange = useCallback(
    (value) => {
      if (conditionalDebounceRef.current) {
        clearTimeout(conditionalDebounceRef.current);
      }

      conditionalDebounceRef.current = setTimeout(() => {
        // Use refs to get latest values (prevents stale closures)
        const currentSelectedField = selectedFieldRef.current;
        const currentFieldValue = fieldValueRef.current;
        let finalValueToSave;

        // Skip localization for prefixText and suffixText
        if (shouldSkipLocalization) {
          finalValueToSave = value; // Save the raw value directly
        } else {
          // Handle localization
          if (currentFieldValue && typeof currentFieldValue === "string") {
            // If a code already exists (and it's a string, not a boolean), update the localization entry
            dispatch(
              updateLocalizationEntry({
                code: currentFieldValue,
                locale: currentLocale || "en_IN",
                message: value,
              })
            );
            finalValueToSave = currentFieldValue; // Save the code instead of the value
          } else if (value && typeof value === "string" && value.trim() !== "") {
            // Create a unique code if no code is provided
            const timestamp = Date.now();
            const fieldName = cField.bindTo.replace(/\./g, "_").toUpperCase();
            const uniqueCode = `FIELD_${fieldName}_${timestamp}`;

            // Update localization entry with the new code
            dispatch(
              updateLocalizationEntry({
                code: uniqueCode,
                locale: currentLocale || "en_IN",
                message: value,
              })
            );
            finalValueToSave = uniqueCode; // Save the generated code
          }
        }

        const newField = { ...currentSelectedField };
        newField[cField.bindTo] = finalValueToSave;
        onFieldChange(newField);
      }, 800);
    },
    [cField.bindTo, onFieldChange, dispatch, currentLocale, shouldSkipLocalization]
  );

  const handleConditionalBlur = useCallback(() => {
    if (conditionalDebounceRef.current) {
      clearTimeout(conditionalDebounceRef.current);
      conditionalDebounceRef.current = null;
    }

    // Use refs for latest values (prevents stale closure when blur fires right after onChange)
    const currentLocalValue = localValueRef.current;
    const currentSelectedField = selectedFieldRef.current;
    const currentFieldValue = fieldValueRef.current;

    // Immediately dispatch the current value with localization handling
    let finalValueToSave;

    // Skip localization for prefixText and suffixText
    if (shouldSkipLocalization) {
      finalValueToSave = currentLocalValue; // Save the raw value directly
    } else {
      if (currentFieldValue && typeof currentFieldValue === "string") {
        dispatch(
          updateLocalizationEntry({
            code: currentFieldValue,
            locale: currentLocale || "en_IN",
            message: currentLocalValue,
          })
        );
        finalValueToSave = currentFieldValue;
      } else if (currentLocalValue && typeof currentLocalValue === "string" && currentLocalValue.trim() !== "") {
        const timestamp = Date.now();
        const fieldName = cField.bindTo.replace(/\./g, "_").toUpperCase();
        const uniqueCode = `FIELD_${fieldName}_${timestamp}`;

        dispatch(
          updateLocalizationEntry({
            code: uniqueCode,
            locale: currentLocale || "en_IN",
            message: currentLocalValue,
          })
        );
        finalValueToSave = uniqueCode;
      }
    }

    const newField = { ...currentSelectedField };
    newField[cField.bindTo] = finalValueToSave;
    onFieldChange(newField);
    isEditingRef.current = false;
  }, [cField.bindTo, cField.type, onFieldChange, dispatch, currentLocale, shouldSkipLocalization]);

  // Check if this is a prefix field for mobileNumber : should only accept numbers
  const isMobileNumberPrefix = selectedField?.format === "mobileNumber" && cField.bindTo === "prefixText";
  // Check if this is a prefix or suffix field for integer/number type
  const isIntegerPrefixOrSuffix = selectedField?.type === "integer" && (cField.bindTo === "prefixText" || cField.bindTo === "suffixText");
  const maxPrefixSuffixLength = 5; // Maximum length for prefix/suffix to prevent UI breaking

  // Read maxLength from config for text/textarea conditional fields
  const cFieldMaxLength = cField.maxLength;
  // Read min/max from config for number conditional fields
  const cFieldMin = cField.min;
  const cFieldMax = cField.max;
  // The field's own hint, replaced by its own message while the entry is outside the limits
  // it sets in the master. Both texts come from the master, so a field that configures
  // neither shows neither.
  const cFieldLimitsHint = cField.type === "number" ? cField.description || "" : "";
  const cFieldRangeError =
    cField.type === "number" && isOutsideLimits(conditionalLocalValue, cFieldMin, cFieldMax) ? cField.validationMessage || "" : "";

  switch (cField.type) {
    case "text":
    case "number":
    case "textarea":
      return (
        <div className="drawer-container-tooltip">
          <FieldV1
            type={isMobileNumberPrefix ? "text" : cField.type}
            label={cField.label ? t(Digit.Utils.locale.getTransformedLocale(`FIELD_DRAWER_LABEL_${cField.label}`)) : null}
            description={cFieldLimitsHint}
            error={cFieldRangeError}
            value={conditionalLocalValue}
            disabled={viewMode}
            onChange={(event) => {
              let newValue = event.target.value;

              // For mobile number prefix, only allow + and numbers and limit length
              if (isMobileNumberPrefix) {
                // Remove any characters that are not digits or +
                newValue = newValue.replace(/[^0-9+]/g, "");
                // Limit the length
                if (newValue.length > maxPrefixSuffixLength) {
                  newValue = newValue.slice(0, maxPrefixSuffixLength);
                }
              }

              // For number type prefix/suffix, limit length
              if (isIntegerPrefixOrSuffix) {
                if (newValue.length > maxPrefixSuffixLength) {
                  newValue = newValue.slice(0, maxPrefixSuffixLength);
                }
              }

              // Enforce maxLength for text/textarea/number/numeric conditional fields
              if ((cField.type === "text" || cField.type === "textarea" || cField.type === "number" || cField.type === "numeric") && cFieldMaxLength && newValue.length > cFieldMaxLength) {
                return;
              }

              isEditingRef.current = true;
              setConditionalLocalValue(newValue);
              localValueRef.current = newValue;
              handleConditionalChange(newValue);
            }}
            onBlur={handleConditionalBlur}
            placeholder={cField.innerLabel ? (innerLabelText || t(cField.innerLabel)) : null}
            populators={{
              fieldPairClassName: "drawer-toggle-conditional-field",
              validation: {
                ...cField.validation,
                ...(cField.type === "number" && cFieldMin !== undefined && { min: cFieldMin }),
                ...(cField.type === "number" && cFieldMax !== undefined && { max: cFieldMax }),
              },
              ...((isMobileNumberPrefix || isIntegerPrefixOrSuffix) && { maxLength: maxPrefixSuffixLength }),
              ...((cField.type === "text" || cField.type === "textarea" || cField.type === "number" || cField.type === "numeric") && cFieldMaxLength && { maxLength: cFieldMaxLength }),
            }}
          />
        </div>
      );
    case "options":
      return (
        // Framing lives in CSS so that nesting this editor inside an options
        // source card can drop the duplicate border.
        <div className="app-config-options-editor">
          {(((selectedField[cField.bindTo] || []).length ? selectedField[cField.bindTo] : [placeholderOption]) || [])?.map((item, index) => (
            <OptionItem
              key={item?.code || index}
              item={item}
              index={index}
              // The last option cannot be removed - a field with no options at
              // all is not a valid state to leave the configurer in.
              canDelete={(selectedField[cField.bindTo] || []).length > 1}
              cField={cField}
              selectedField={selectedField}
              onFieldChange={onFieldChange}
              viewMode={viewMode}
              onDelete={() => {
                const filtered = (selectedField[cField.bindTo] || []).filter((i) => i.code !== item.code);
                onFieldChange({ ...selectedField, [cField.bindTo]: filtered });
              }}
            />
          ))}

          {!viewMode && (<Button
            type="button"
            icon="AddIcon"
            size="medium"
            variation="secondary"
            label={t(I18N_KEYS.APP_CONFIGURATION.ADD_OPTIONS_SIDEPANEL)}
            title={t(I18N_KEYS.APP_CONFIGURATION.ADD_OPTIONS_SIDEPANEL)}
            className={`app-config-add-option-button`}
            style={{width:"100%"}}
            onClick={() => {
              const current = selectedField[cField.bindTo] || [];
              // The first row is on screen before it exists in the data, so adding
              // has to materialise it as well - appending to the data alone would
              // make the new row take the place of the one already shown.
              const base = current.length ? current : [placeholderOption];
              onFieldChange({ ...selectedField, [cField.bindTo]: [...base, { code: crypto.randomUUID(), name: "" }] });
            }}
          />)}
        </div>
      );

    case "dropdown":
      const dropdownOptionKey = cField.optionKey || "schemaCode";
      const bindValue = selectedField[cField.bindTo];
      return (
        <div className="drawer-container-tooltip" style={{ marginTop: "8px" }}>
          <FieldV1
            type="dropdown"
            label={cField.label ? t(Digit.Utils.locale.getTransformedLocale(`${cField.label}`)) : null}
            value={cField.options?.find((i) => i[dropdownOptionKey] === bindValue) || null}
            onChange={(value) => onFieldChange({ ...selectedField, [cField.bindTo]: value?.[dropdownOptionKey] })}
            placeholder={cField.innerLabel ? t(cField.innerLabel) : null}
            disabled={viewMode}
            populators={{
              options: cField.options || [],
              optionsKey: dropdownOptionKey,
              fieldPairClassName: "drawer-toggle-conditional-field",
              disablePortal: true,
              optionsCustomStyle: { maxHeight: "10vh" }
            }}
          />
        </div>
      );

    case "dependencyFieldWrapper":
      return selectedField?.type !== "template" ? <NewDependentFieldWrapper t={t} viewMode={viewMode} /> : <></>;

    case "radioOptions":
      return (
        <RadioButtons
          options={cField?.options}
          additionalWrapperClass="app-config-radio"
          selectedOption={cField?.options?.find((i) => i.pattern === selectedField?.[cField?.bindTo])}
          onSelect={(value) => {
            onFieldChange({ ...selectedField, [cField?.bindTo]: value?.pattern });
          }}
          optionsKey="code"
          disabled={viewMode}
        />
      );

    default:
      return null;
  }
});

// `mode` is the stored value and the one the preview reads; `code` is only the
// localisation key for the label. Keeping them separate means renaming a label
// cannot quietly change stored behaviour.
const COUNTRY_CODE_MODES = [
  { mode: "FIXED", code: "APPCONFIG_FIXED_COUNTRY_CODE" },
  { mode: "DYNAMIC", code: "APPCONFIG_DYNAMIC_COUNTRY_CODE" },
];

// Editor for a mobile number field's country code prefix.
//
// Both modes write the same prefixText and differ only in how it is entered:
// Fixed picks from the country list, Dynamic accepts any typed string. Neither
// the mode nor showCountryCodeDropdown survives the config transforms, so a
// reopened configuration re-derives the mode from prefixText alone.
const CountryCodePrefixField = React.memo(({ panelItem, selectedField, onFieldChange, viewMode }) => {
  const { t } = useTranslation();
  const [modeOverride, setModeOverride] = useState(null);
  const prefixText = selectedField?.prefixText || "";
  const stateId = Digit.ULBService.getStateId();

  // Read from the same master the preview's own picker uses, so the panel can
  // never offer a code the preview is unable to render.
  const { data: countries, isLoading } = Digit.Hooks.useCustomMDMS(
    stateId,
    "common-masters",
    [{ name: "CountryCodes" }],
    {
      select: (data) =>
        (data?.["common-masters"]?.["CountryCodes"] || [])
          .filter((country) => !country.hasOwnProperty("active") || country.active)
          .map((country) => ({ ...country, displayLabel: `${country.dialCode} ${country.name}` })),
      enabled: Boolean(stateId),
      staleTime: 300000,
    }
  );

  const matchedCountry = (countries || []).find((country) => country.dialCode === prefixText) || null;
  // Assume Fixed unless there is positive evidence otherwise: only a code that
  // is present yet missing from the list can have been typed by hand. An empty
  // code, or a list that has not loaded yet, proves nothing either way.
  const looksFixed = !prefixText || isLoading || !countries?.length || Boolean(matchedCountry);
  const mode = modeOverride || selectedField?.countryCodeMode || (looksFixed ? "FIXED" : "DYNAMIC");

  // What each mode last held. Both modes write the same prefixText, so without this a country
  // picked under Fixed would show up already typed into Dynamic. Kept only while the panel is
  // open: a saved field stores prefixText alone, and its mode is worked out from that on reopen.
  const lastValueByMode = useRef({ FIXED: "", DYNAMIC: "" });

  // The mode is stored separately from showCountryCodeDropdown because that
  // flag also signals that the toggle itself is on. Reusing it would switch the
  // whole toggle off as soon as the prefix box was cleared in Dynamic mode.
  const selectMode = (option) => {
    const nextMode = option?.mode;
    // Picking the mode already in use changes nothing, and swapping values would discard what
    // the user has just entered.
    if (!nextMode || nextMode === mode) return;

    // Put the current value aside and bring back whatever the mode being opened last held,
    // which is nothing until that mode has been used.
    lastValueByMode.current[mode] = prefixText;
    setModeOverride(nextMode);
    onFieldChange({
      ...selectedField,
      countryCodeMode: nextMode,
      showCountryCodeDropdown: true,
      prefixText: lastValueByMode.current[nextMode] || "",
    });
  };

  // Reuse the master's own text config so the prefix input keeps the
  // constraints already defined for it rather than duplicating them here.
  const dynamicField = panelItem?.conditionalField?.[0];

  return (
    <>
      <RadioButtons
        options={COUNTRY_CODE_MODES}
        additionalWrapperClass="app-config-radio"
        selectedOption={COUNTRY_CODE_MODES.find((option) => option.mode === mode)}
        onSelect={selectMode}
        optionsKey="code"
        disabled={viewMode}
      />
      {mode === "FIXED" ? (
        <div className="drawer-container-tooltip" style={{ marginTop: "8px" }}>
          <FieldV1
            type="dropdown"
            label={t("APPCONFIG_CHOOSE_FIXED_COUNTRY_CODE")}
            value={matchedCountry}
            onChange={(country) =>
              onFieldChange({
                ...selectedField,
                prefixText: country?.dialCode || "",
                countryCodeMode: "FIXED",
                showCountryCodeDropdown: true,
              })
            }
            disabled={viewMode || isLoading}
            populators={{
              options: countries || [],
              optionsKey: "displayLabel",
              fieldPairClassName: "drawer-toggle-conditional-field",
              disablePortal: true,
              optionsCustomStyle: { maxHeight: "10vh" },
            }}
          />
        </div>
      ) : (
        dynamicField && (
          <ConditionalField cField={dynamicField} selectedField={selectedField} onFieldChange={onFieldChange} viewMode={viewMode} />
        )
      )}
    </>
  );
});

// Where a field's options come from. isMdms already models exactly this choice,
// so the radio only moves the decision into the open - nothing new is stored.
const OPTION_SOURCE_MODES = [
  { mode: "EXISTING", code: "APPCONFIG_PULL_FROM_EXISTING_DATA" },
  { mode: "MANUAL", code: "APPCONFIG_ENTER_OPTIONS_MANUALLY" },
];

// Picks the source of a dropdown/select/radio field's options. The two editors
// come from the panel master's own conditionalField entries, keyed on the
// condition flag, so the schema list and the manual rows stay master-driven.
const OptionsSourceField = React.memo(({ panelItem, selectedField, onFieldChange, viewMode }) => {
  const { t } = useTranslation();
  const isExisting = Boolean(selectedField?.isMdms);
  const editors = Array.isArray(panelItem?.conditionalField) ? panelItem.conditionalField : [];
  const activeEditor = editors.find((editor) => Boolean(editor?.condition) === isExisting);

  // Both cards belong to one radio group, so the group name has to be unique per
  // field - otherwise two fields' panels would share a selection.
  const groupName = `optionsSource-${selectedField?.id || selectedField?.key || selectedField?.fieldName || panelItem?.label}`;

  // Only the mode is written. Whatever the other mode held is left untouched, so
  // switching back and forth does not discard a schema choice or typed options.
  const selectMode = (option) => {
    onFieldChange({ ...selectedField, isMdms: option?.mode === "EXISTING" });
  };

  return (
    <div className="app-config-options-source">
      {/* The section keeps its heading; only the on/off control is replaced,
          so the master's existing label still names this group. */}
      <div className="app-config-options-source-label digit-switch-label">
        {t(Digit.Utils.locale.getTransformedLocale(`FIELD_DRAWER_LABEL_${panelItem.label}`))}
      </div>
      {OPTION_SOURCE_MODES.map((option) => {
        const isSelected = option.mode === (isExisting ? "EXISTING" : "MANUAL");
        return (
          <Card key={option.mode} className={`app-config-options-source-card${isSelected ? " selected" : ""}`}>
            <RadioButtons
              options={[option]}
              name={groupName}
              additionalWrapperClass="app-config-radio"
              selectedOption={isSelected ? option : null}
              onSelect={() => selectMode(option)}
              optionsKey="code"
              disabled={viewMode}
            />
            {/* The editor belongs to the choice, so it renders inside that card
                rather than below both. */}
            {isSelected && activeEditor && (
              <ConditionalField cField={activeEditor} selectedField={selectedField} onFieldChange={onFieldChange} viewMode={viewMode} />
            )}
          </Card>
        );
      })}
    </div>
  );
});

// Simple tabs component - exported for use in SidePanelApp header
export const Tabs = React.memo(({ tabs, activeTab, onTabChange }) => {
  const { t } = useTranslation();

  return (
    <div className="configure-app-tabs">
      {tabs.map((tab) => (
        <button key={tab} className={`configure-app-tab-head ${activeTab === tab ? "active" : ""} hover`} onClick={() => onTabChange(tab)}>
          <p style={{ margin: 0, position: "relative"}}>{t(`TAB_${tab.toUpperCase()}`)}</p>
        </button>
      ))}
    </div>
  );
});

// The parts of a group that get their own switch, e.g. the Female and Male cards.
//
// Only children that are containers themselves count. A count and the label explaining it are
// one thing, so listing them here would hand back the separate switches grouping removed.
const getGroupChildren = (field) => {
  const branch = field?.children || field?.child;
  if (!branch) return [];
  return (Array.isArray(branch) ? branch : [branch]).filter(
    (child) => child && typeof child === "object" && child.fieldName && (child.children || child.child)
  );
};

// Look a node up in the live page. `selectedField` is a copy taken when the row was clicked,
// so a switch reading from it would still show the old state after the first toggle.
const findTemplateNode = (node, fieldName, role, key) => {
  if (!node || !fieldName) return null;

  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findTemplateNode(item, fieldName, role, key);
      if (found) return found;
    }
    return null;
  }

  if (typeof node !== "object") return null;

  if (
    node.fieldName === fieldName &&
    (key === undefined || node.key === undefined || node.key === key) &&
    (!role || node.role === role)
  ) {
    return node;
  }

  for (const branch of [node.children, node.child, node.primaryAction, node.secondaryAction]) {
    if (!branch) continue;
    const found = findTemplateNode(branch, fieldName, role, key);
    if (found) return found;
  }
  return null;
};

function NewDrawerFieldComposer({ activeTab, onTabChange, viewMode }) {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  // Get data from Redux
  const { selectedField, selectedFieldPath, currentData } = useSelector((state) => state.remoteConfig);
  const customTranslate = useCustomTranslate();
  // The switchable parts of a grouped element (see getGroupChildren above)
  const groupChildren = useMemo(
    () => (selectedField?.groupAsSingleElement === true ? getGroupChildren(selectedField) : []),
    [selectedField]
  );
  const { byName: fieldTypeMaster } = useSelector((state) => state.fieldTypeMaster);
  const { byName: panelProperties } = useSelector((state) => state.fieldPanelMaster);
  // State to track validation errors
  const [validationErrors, setValidationErrors] = useState([]);

  // Get panel configuration - using fixed key 'drawerPanelConfig'
  const panelConfig = panelProperties?.drawerPanelConfig || {};
  const tabs = Object.keys(panelConfig);
  // Get current tab properties
  const currentTabProperties = useMemo(() => {
    return panelConfig[activeTab] || [];
  }, [panelConfig, activeTab]);

  // Get field type from field type master - using fixed key 'fieldTypeMappingConfig'
  const fieldType = useMemo(() => {
    if (!selectedField || !fieldTypeMaster?.fieldTypeMappingConfig) {
      return selectedField?.type || "textInput";
    }
    return getFieldTypeFromMasterData2(selectedField, fieldTypeMaster.fieldTypeMappingConfig);
  }, [selectedField, fieldTypeMaster]);

  // Filter properties based on field type visibility
  const visibleTabProperties = useMemo(() => {
    return currentTabProperties.filter((panelItem) => {
      // Skip properties the config has scoped to other fields by name
      if (!isPanelItemEnabledForField(panelItem, selectedField?.fieldName)) {
        return false;
      }

      // Skip properties that need a part of the field this one does not have (e.g. a tap-tracking
      // switch on a button the base config did not make trackable)
      if (!isPanelItemEnabledForFieldData(panelItem, selectedField)) {
        return false;
      }

      // If visibilityEnabledFor is empty, the field is always visible
      if (!panelItem?.visibilityEnabledFor || panelItem.visibilityEnabledFor.length === 0) {
        return true;
      }
      // Check if current field type matches any of the enabled types
      return panelItem.visibilityEnabledFor.includes(fieldType) && panelItem?.isPopupProperty !== true;
    });
  }, [currentTabProperties, fieldType, selectedField]);

  // Function to collect validation errors for the selected field (group validations only)
  // Note: Mandatory conditional field validation is now handled in AppConfigurationWrapper for ALL fields
  const checkValidationErrors = useCallback(() => {
    const errors = [];

    // Check all tabs for group fields with validation expressions (for selected field only)
    Object.keys(panelConfig).forEach((tabKey) => {
      const tabProperties = panelConfig[tabKey] || [];

      tabProperties.forEach((panelItem) => {
        // Check if this field is visible for current field type
        const isVisible =
          !panelItem?.visibilityEnabledFor ||
          panelItem.visibilityEnabledFor.length === 0 ||
          panelItem.visibilityEnabledFor.includes(fieldType);

        if (!isVisible) return;

        // A property that is not shown for this field is not validated for it either, so hiding
        // one can never raise an error with no control on screen to clear it
        if (!isPanelItemEnabledForField(panelItem, selectedField?.fieldName)) return;

        // Check group fields with validation expressions
        if (panelItem.fieldType === "group" && panelItem.validationExpression) {
          // The same helper the panel uses, so a rule shown in red there is the one that stops the
          // save. It returns true for a half-filled group and for an expression that throws, which
          // is what the copy that used to live here did by skipping the error push in those cases.
          if (!evaluateGroupExpression(selectedField, panelItem.validationExpression)) {
            errors.push({
              fieldLabel: panelItem.label,
              message: panelItem.validationMessage,
              tab: tabKey,
            });
          }
        }
      });
    });

    setValidationErrors(errors);
    return errors;
  }, [panelConfig, selectedField, fieldType]);

  // Update validation errors when selectedField changes
  useEffect(() => {
    if (selectedField) {
      checkValidationErrors();
    }
  }, [selectedField, checkValidationErrors]);

  // Note: window.__appConfig_hasValidationErrors is now set in AppConfigurationWrapper
  // to validate ALL fields, not just the selected field

  // Handle field changes
  const handleFieldChange = (updatedField) => {
    dispatch(updateSelectedField(updatedField));
  };

  // Handle tab change with validation
  const handleTabChange = (newTab) => {
    const errors = checkValidationErrors();
    if (errors.length > 0) {
      // Show toast error and prevent tab switch
      const errorMessage = errors.map((err) => {
        // Handle error messages with parameters
        if (err.messageParams) {
          return t(err.message, err.messageParams);
        }
        return t(err.message);
      }).join(", ");
      // Show toast via window callback if available
      if (window.__appConfig_showToast && typeof window.__appConfig_showToast === "function") {
        window.__appConfig_showToast({
          key: "error",
          label: errorMessage,
        });
      }
      return;
    }
    onTabChange(newTab);
  };

  // Don't render if no field selected
  if (!selectedField) {
    return (
      <div style={{ padding: "16px" }}>
        <p>{t(I18N_KEYS.APP_CONFIGURATION.APP_CONFIG_NO_FIELD_SELECTED)}</p>
      </div>
    );
  }

  return (
    <Fragment>
      {/* Moved to SidePanelApp header for sticky behavior */}
      {/* <div className="app-config-drawer-subheader">
        <div className={"app-config-drawer-subheader-text"}>{t(I18N_KEYS.APP_CONFIGURATION.APPCONFIG_PROPERTIES)}</div>
        <span className="icon-wrapper new">
          <ConsoleTooltip className="app-config-tooltip new" toolTipContent={t(I18N_KEYS.APP_CONFIGURATION.TIP_APPCONFIG_PROPERTIES)} />
        </span>
      </div>
      <Divider /> */}

      {/* Tabs - Moved to SidePanelApp header for sticky behavior */}
      {/* <Tabs tabs={tabs} activeTab={activeTab} onTabChange={handleTabChange} /> */}

      {/* Tab Description */}
      <TextBlock
        body=""
        caption={
          selectedField?.type === "template"
            ? t(`CMP_DRAWER_WHAT_IS_${activeTab.toUpperCase()}_${selectedField?.type?.toUpperCase()}`)
            : t(`CMP_DRAWER_WHAT_IS_${activeTab.toUpperCase()}`)
        }
        header=""
        captionClassName="camp-drawer-caption main"
        subHeader=""
      />

      {/* Hidden Field Warning */}
      {selectedField?.hidden && (
        <div style={{ marginBottom: "16px" }}>
          <Tag showIcon={true} label={t(I18N_KEYS.APP_CONFIGURATION.CMP_DRAWER_FIELD_DISABLED_SINCE_HIDDEN)} type="warning" />
        </div>
      )}

      {/* Field Properties */}
      <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
        {visibleTabProperties.map((panelItem, panelItemIndex) => {
          const bindTo = panelItem?.bindTo || "";

          // If bindTo has ".", take the first part (parent key), otherwise use the whole bindTo
          const parentKey = bindTo.includes(".") ? bindTo.split(".")[0] : bindTo;

          // The page-level info card pseudo-field (conditions.infoCardText) has no configurable
          // title — the app hardcodes it — so only its message (description) is editable
          if (selectedField?.__pageInfoCard && parentKey === "label") return null;

          // A read-only field is auto-filled, so the Required control is hidden (see the
          // toggle case in RenderField) — skip the wrapper too or an empty card renders
          if (panelItem?.fieldType === "toggle" && bindTo === "required" && selectedField?.readOnly === true) return null;

          const shouldShowToggle = !(
            (
              selectedField?.format === "panelCard" &&
              parentKey && // not empty
              selectedField?.[parentKey] === undefined
            ) // hide if missing
          );
          if (!shouldShowToggle) return null;

          // Keyed by the selected field too - see ConditionalField key note.
          //
          // The panel item part has to stay unique within a render: not every entry in the
          // master carries an id, and two entries without one produced the same key. React
          // matches children by key, so the duplicates could not be paired up and the stale
          // one was left behind on the next selection, stacking up another copy of that
          // property each time a different field was picked.
          const panelItemKey = `${selectedField?.id ?? selectedField?.fieldName ?? ""}-${panelItem.id ?? panelItem.label ?? panelItemIndex}`;
          const renderedField = (
            <RenderField panelItem={panelItem} selectedField={selectedField} onFieldChange={handleFieldChange} fieldType={fieldType} viewMode={viewMode} />
          );

          // An info card is a note about the field rather than a property to edit, so it stands on
          // its own instead of sitting inside the container the editable properties share.
          if (panelItem?.fieldType === "infoCard") {
            return <Fragment key={panelItemKey}>{renderedField}</Fragment>;
          }

          return (
            <div key={panelItemKey} className="drawer-toggle-field-container">
              {renderedField}
            </div>
          );
        })}

        {/* No properties message. A group carries its switches below rather than panel
            properties, so it is configured even when this list is empty. */}
        {visibleTabProperties.length === 0 && groupChildren.length === 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
            <Tag showIcon={true} label={t(`CMP_DRAWER_NO_CONFIG_ERROR_${activeTab.toUpperCase()}`)} type="error" />
          </div>
        )}
      </div>
      {/* Switches for the parts of a group. The group is one row in Page properties, so its parts
          are not listed there - this is where they are turned on and off. `cascade` carries the
          switch down the subtree, so turning Female off takes its count and its label with it. */}
      {selectedField?.groupAsSingleElement === true &&
        activeTab === "content" &&
        groupChildren.map((child) => {
            // Read the switch position from the live page, not from the selected-field copy
            const liveChild =
              findTemplateNode(currentData?.body, child.fieldName, child.role, child.key) ||
              findTemplateNode(currentData?.footer, child.fieldName, child.role, child.key) ||
              child;
            const isOn = liveChild.hidden !== true;
            return (
            // One container per switch - the wrapper the panel's own properties use - so each
            // part reads as its own row rather than a single boxed list.
            <div key={child.fieldName} className="drawer-toggle-field-container">
            <Switch
              // Switch keeps its position internally, so re-key on the state to make it follow
              // the config when that is changed from anywhere else.
              key={`${child.fieldName}-${isOn ? "on" : "off"}`}
              label={customTranslate(child.label)?.trim() || customTranslate(child.fieldName)?.trim() || child.fieldName}
              isCheckedInitially={isOn}
              onToggle={() =>
                dispatch(
                  hideField({
                    fieldName: child.fieldName,
                    cardIndex: selectedFieldPath?.cardIndex,
                    role: child.role,
                    key: child.key,
                    cascade: true,
                  })
                )
              }
              disable={viewMode}
              isLabelFirst={true}
              // group-child-switch is only for styling these switches; nothing else carries it
              className={"digit-sidepanel-switch-wrap sidepanel group-child-switch"}
            />
            </div>
            );
          })}
      {/* Popup Properties Section - Only for actionPopup field type */}
      {fieldType === "actionPopup" && activeTab === "content" && (
        <PopupConfigEditor selectedField={selectedField} viewMode={viewMode} />
      )}
    </Fragment>
  );
}

export default React.memo(NewDrawerFieldComposer);
