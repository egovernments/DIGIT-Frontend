/**
 * Helper for scoping drawer panel properties to individual fields
 */

/**
 * Whether a panel property applies to the given field.
 *
 * Properties are normally scoped by field type, so every field of that type shows the same set.
 * These two optional lists narrow that further, by field name:
 *
 *   visibilityEnabledForFields  - show only for the fields listed
 *   visibilityDisabledForFields - show for every field except the ones listed
 *
 * A property that uses neither is not narrowed, so existing configuration is unaffected.
 *
 * @param {Object} panelItem - the panel property being checked
 * @param {string} fieldName - name of the field the property would be shown for
 * @returns {boolean} false only when the property's lists exclude this field
 */
/**
 * Whether a panel property's required part of the field is there.
 *
 *   visibleWhenPathExists - a dot path into the field, e.g. "analytics" or "primaryAction.analytics".
 *                           The property is shown only when that path holds a value.
 *
 * Used for properties that switch something the base config has to offer first, such as tracking
 * a button's taps. A property without the key is not affected.
 *
 * @param {Object} panelItem - the panel property being checked
 * @param {Object} field - the field the property would be shown for
 * @returns {boolean} false only when the property names a path the field does not have
 */
export const isPanelItemEnabledForFieldData = (panelItem, field) => {
  const path = panelItem?.visibleWhenPathExists;
  if (typeof path !== "string" || path.length === 0) return true;

  let node = field;
  for (const key of path.split(".")) {
    if (node === null || node === undefined || typeof node !== "object") return false;
    node = node[key];
  }
  return node !== null && node !== undefined;
};

export const isPanelItemEnabledForField = (panelItem, fieldName) => {
  const enabledFields = panelItem?.visibilityEnabledForFields;
  if (Array.isArray(enabledFields) && enabledFields.length > 0 && !enabledFields.includes(fieldName)) {
    return false;
  }

  const disabledFields = panelItem?.visibilityDisabledForFields;
  if (Array.isArray(disabledFields) && disabledFields.includes(fieldName)) {
    return false;
  }

  return true;
};
