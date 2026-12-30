import React from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@egovernments/digit-ui-components";
import { I18N_KEYS } from "../../utils/i18nKeyConstants";
import { FAILURE } from "../../utils/commodityApi";

const KEYS = I18N_KEYS.COMMODITY_MANAGEMENT;

/**
 * Renders the §2.4 failure states.
 *
 * The whole point of the error contract is that a failed call stops looking like
 * an empty result. Rendering a table with zero rows for any of these — or worse,
 * a "0" tile — is the bug this replaces, so callers must check `hasFailed` and
 * render this INSTEAD of their table, never alongside it.
 *
 * Returns null when there is nothing wrong, so it is safe to drop in
 * unconditionally.
 */
const CommodityDataState = ({ failure, errorCode, onRetry }) => {
  const { t } = useTranslation();

  if (!failure || failure === FAILURE.NONE) return null;

  // BAD_REQUEST is a console bug: the request was malformed, so retrying sends
  // the same malformed request. Everything else is worth another attempt.
  const canRetry = failure !== FAILURE.BAD_REQUEST && typeof onRetry === "function";

  return (
    <div className="commodity-data-state" role="alert">
      <p className="commodity-data-state-message">{t(KEYS.HCM_DATA_LOAD_FAILED)}</p>
      {canRetry && (
        <Button
          type="button"
          variation="secondary"
          size="small"
          label={t(KEYS.HCM_RETRY)}
          onClick={onRetry}
        />
      )}
      {/* The code is not translated on purpose: it is for whoever is reading a
          screenshot in a bug report, not for the user. */}
      {errorCode && <span className="commodity-data-state-code">{errorCode}</span>}
    </div>
  );
};

/**
 * Warnings that accompany data which did load, but is known to be incomplete.
 * These sit above the table rather than replacing it.
 */
export const CommodityDataWarnings = ({
  productsDropped,
  facilitiesDropped,
  facilityScopeComplete = true,
  noMeasuresMatched,
}) => {
  const { t } = useTranslation();

  // Nothing in the campaign carries an entry type or status, so no total can be
  // computed. §3.3 is explicit that this shows a warning, never zeros.
  if (noMeasuresMatched) {
    return (
      <div className="commodity-data-warning" role="alert">
        {t(KEYS.HCM_NO_MEASURES_MATCHED)}
      </div>
    );
  }

  if (!productsDropped && !facilitiesDropped && facilityScopeComplete) return null;

  return (
    <div className="commodity-data-warning" role="alert">
      {t(KEYS.HCM_PRODUCTS_DROPPED)}
    </div>
  );
};

export default CommodityDataState;
