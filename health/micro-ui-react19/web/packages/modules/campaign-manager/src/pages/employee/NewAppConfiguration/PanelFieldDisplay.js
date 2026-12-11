import { Tag, LabelFieldPair, Switch } from "@egovernments/digit-ui-components";
import React, { Fragment, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useSelector } from "react-redux";
import { PRIMARY_COLOR } from "../../../utils";
import { DustbinIcon } from "../../../components/icons/DustbinIcon";
import { getFieldTypeFromMasterData } from "./helpers";
import { getFieldTypeFromMasterData2 } from "./helpers/getFieldTypeFromMasterData";
import { I18N_KEYS } from "../../../utils/i18nKeyConstants";

// Every field row has the same toggle and delete controls, so a screen reader heard the same name
// on every row. Add the field's label to the name, e.g. "Toggle field visibility: Survey date".
const withFieldLabel = (actionName, fieldLabel) =>
  typeof fieldLabel === "string" && fieldLabel.trim() ? `${actionName}: ${fieldLabel}` : actionName;

// Component to toggle visibility of a field if it is not mandatory and not marked for deletion
const ToggleVisibilityControl = ({ config, onToggle, resetKey, fieldLabel }) => {
  const { t } = useTranslation();
  if (config?.deleteFlag || config?.mandatory) return null;

  return (
    <div
      onClick={(e) => {
        e.stopPropagation();
        if(onToggle != null)
        {
          onToggle();
        }
      }}
      className="appConfigLabelField-toggleVisibility"
    >
      {/* Switch keeps its own state, so key it on the real value (plus a reset counter bumped when a
          toggle is refused) - otherwise a blocked click leaves the switch showing the wrong state.
          No visible label here, so give the switch an accessible name explicitly. */}
      <Switch
        key={`${config?.hidden === true ? "off" : "on"}-${resetKey || 0}`}
        label=""
        ariaLabel={withFieldLabel(t(I18N_KEYS.APP_CONFIGURATION.APP_CONFIG_TOGGLE_FIELD_VISIBILITY), fieldLabel)}
        isCheckedInitially={config?.hidden !== true}
        disable={onToggle == null}
      />
    </div>
  );
};

// Component to render a delete button (dustbin icon) if deletion is allowed
const DeleteFieldControl = ({ isDelete, onDelete, fieldLabel }) => {
  const { t } = useTranslation();
  if (!isDelete) return null;

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={withFieldLabel(t(I18N_KEYS.APP_CONFIGURATION.APP_CONFIG_DELETE_FIELD), fieldLabel)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          if (onDelete != null) onDelete();
        }
      }}
      onClick={(e) => {
        e.stopPropagation();
        if(onDelete != null)
        {
          onDelete();}

      }}
      style={{
        cursor: "pointer",
        fontWeight: "600",
        marginLeft: "1rem",
        fontSize: "1rem",
        color: PRIMARY_COLOR,
        display: "flex",
        gap: "0.5rem",
        alignItems: "center",
        marginTop: "1rem",
      }}
    >
      <DustbinIcon />
    </div>
  );
};

// Main component to display a panel field with label, tag, visibility toggle, and delete option
// Used for all non-header field types (no switch needed)
const PanelFieldDisplay = ({ type, label, config, onHide: onToggle, isDelete, onDelete, rest, onSelectField, hideToggle, toggleResetKey }) => {
  const { t } = useTranslation();
  const { byName: fieldTypeMaster } = useSelector((state) => state.fieldTypeMaster);
  const componentRef = useRef(null);

  // Check if field has configurable (non-custom) visibility conditions
  const expressions = config?.visibilityCondition?.expression;
  const isDependent = Array.isArray(expressions) && expressions.filter((e) => e.type !== "custom").length > 0;
  // A panel card is the whole screen - toggling it off would just blank the preview, so the screen
  // exposes no visibility toggles at all and only its heading/description stay editable.
  const hasToggle = !config?.deleteFlag && !config?.mandatory && !hideToggle;

  return (
    <div
      ref={componentRef}
      // Lets a click in the preview find this row and bring it into view
      data-field-name={rest?.fieldName || config?.fieldName}
      onClick={(e) => {
        e.stopPropagation();
        if(onSelectField != null)
        {
          onSelectField();
        }
      }}
      className="app-config-field-wrapper"
      style={{}}
    >
      <LabelFieldPair className={`appConfigLabelField`}>
        <div className={`appConfigLabelField-label-container ${hasToggle ? "toggle" : ""}`} style={hasToggle ? {width:"70%"} : {width:"100%"}}>
          <div className={`appConfigLabelField-label ${hasToggle ? "toggle" : ""}`}>
            <span>{label}</span>
          </div>
          <div style={{ display: "flex", gap: "4px", alignItems: "center", flexWrap: "wrap" }}>
            {isDependent && (
              <Tag icon="" label={t(I18N_KEYS.APP_CONFIGURATION.DEPENDENT_FIELD_TAG)} className="app-config-field-tag dependent-field-tag" labelStyle={{}} showIcon={false} style={{}} type={"warning"} stroke={true} />
            )}
            <Tag
              icon=""
              label={t(
                getFieldTypeFromMasterData2(
                  config || { type, format: rest?.format, fieldName: rest?.fieldName },
                  fieldTypeMaster.fieldTypeMappingConfig
                )
              )}
              className={`app-config-field-tag normal`}
              labelStyle={{}}
              showIcon={false}
              style={{}}
            />
          </div>
        </div>

        {/* Control to show/hide the field */}
        {!hideToggle && <ToggleVisibilityControl config={config} onToggle={onToggle != null ? onToggle : null} resetKey={toggleResetKey} fieldLabel={label} />}

        {/* Control to delete the field */}
        <DeleteFieldControl isDelete={isDelete} onDelete={onDelete != null ? onDelete : null} config={config} fieldLabel={label} />
      </LabelFieldPair>
    </div>
  );
};

export default React.memo(PanelFieldDisplay);