import React, { useState, useEffect, Fragment } from "react";
import { useTranslation } from "react-i18next";
import { FieldV1, Card, LabelFieldPair, HeaderComponent } from "@egovernments/digit-ui-components";
import { handleCreateValidate } from "../../utils/handleCreateValidate";
import { I18N_KEYS } from "../../utils/i18nKeyConstants";

const DateSelection = ({ onSelect, formData, ...props }) => {
  const { t } = useTranslation();
  const ONE_DAY_IN_MS = 24 * 60 * 60 * 1000;
  const today = Digit.Utils.date.getDate(Date.now() + ONE_DAY_IN_MS);
  const [startDate, setStartDate] = useState(formData?.DateSelection?.startDate); // Set default start date to today
  const [endDate, setEndDate] = useState(formData?.DateSelection?.endDate); // Default end date
  const [error, setError] = useState(null);
  const [startValidation, setStartValidation] = useState(null);

  useEffect(() => {
    if (formData?.DateSelection) {
      setStartDate(formData.DateSelection.startDate);
      setEndDate(formData.DateSelection.endDate);
    }
  }, [formData]);

  useEffect(() => {
    if (startDate || endDate) {
      const formData = { DateSelection: { startDate, endDate } };
      const validationResult = handleCreateValidate(formData);

      if (validationResult !== true && startValidation) {
        if (validationResult.label === "HCM_CAMPAIGN_DATE_MISSING") {
          if (!startDate) {
            setError({ startDate: "CAMPAIGN_START_DATE_ERROR" });
          } else if (!endDate) {
            setError({ endDate: "CAMPAIGN_END_DATE_ERROR" });
          }
        } else if (validationResult.label === "HCM_CAMPAIGN_END_DATE_EQUAL_START_DATE") {
          setError({ endDate: "CAMPAIGN_END_DATE_SAME_ERROR" });
        } else if (validationResult.label === "HCM_CAMPAIGN_END_DATE_BEFORE_START_DATE") {
          setError({ endDate: "CAMPAIGN_END_DATE_BEFORE_ERROR" });
        }
        onSelect("DateSelection", { startDate, endDate });
      } else {
        setError(null);
        onSelect("DateSelection", { startDate, endDate });
      }
    }
  }, [startDate, endDate]);

  return (
    <Card>
      <HeaderComponent headingLevel={2} styles={{}} className="digit-header-content digit-card-section-header titleStyle date-selection ">
        {t(I18N_KEYS.CAMPAIGN_CREATE.HCM_CAMPAIGN_DATES_HEADER)}
      </HeaderComponent>
      <p className="dates-description digit-header-content SubHeadingClass">{t(I18N_KEYS.CAMPAIGN_CREATE.HCM_CAMPAIGN_DATES_DESC)}</p>
      <LabelFieldPair className={"boldLabel"} style={{borderRadius:"12px"}} vertical={false} removeMargin={false}>
        <div className="digit-header-content label " style={{ display: "flex", alignItems: "center", marginTop: "0.5rem" }}>
          <div>{t(I18N_KEYS.CAMPAIGN_CREATE.HCM_CAMPAIGN_DATES)}</div>
          <span className="mandatory-date">*</span>
        </div>
        <div className="date-field-container">
          <FieldV1
            error={error?.startDate ? t(error?.startDate) : ""}
            withoutLabel={true}
            type="date"
            value={startDate}
            // disabled={new Date(startDate) <= new Date(Digit.Utils.date.getDate(Date.now()))}
            placeholder={t(I18N_KEYS.COMMON.HCM_START_DATE)}
            populators={{
              newDateFormat: true,
              min: Digit.Utils.date.getDate(Date.now() + ONE_DAY_IN_MS),
            }}
            min={Digit.Utils.date.getDate(Date.now() + ONE_DAY_IN_MS)}
            onChange={(d) => {
              const localDate = new Date(d);
              localDate.setHours(0, 0, 0, 0); // Local midnight
              // Add 5.5 hours so UTC becomes local midnight
              const adjustedDate = new Date(localDate.getTime() + 19800000);
              const isoString = adjustedDate.toISOString();
              setStartDate(isoString);
            }}
          />
          <FieldV1
            error={error?.endDate ? t(error?.endDate) : ""}
            withoutLabel={true}
            type="date"
            value={endDate}
            placeholder={t(I18N_KEYS.COMMON.HCM_END_DATE)}
            populators={{
              newDateFormat: true,
              min: Digit.Utils.date.getDate(Date.now() + 2 * ONE_DAY_IN_MS),
            }}
            // disabled={new Date(startDate) <= new Date(Digit.Utils.date.getDate(Date.now()))}
            min={Digit.Utils.date.getDate(Date.now() + 2 * ONE_DAY_IN_MS)}
            onChange={(d) => {
              setStartValidation(true);
              const localDate = new Date(d);
              localDate.setHours(0, 0, 0, 0); // Local midnight
              // Add 5.5 hours so UTC becomes local midnight
              const adjustedDate = new Date(localDate.getTime() + 19800000);
              const isoString = adjustedDate.toISOString();
              setEndDate(isoString);
            }}
          />
        </div>
      </LabelFieldPair>
    </Card>
  );
};

export default DateSelection;
