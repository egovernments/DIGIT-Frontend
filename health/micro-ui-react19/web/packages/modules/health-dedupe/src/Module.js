import React from "react";
import { EmployeeModuleCard } from "@egovernments/digit-ui-react-components";
import { Loader } from "@egovernments/digit-ui-components";
import ReviewPage from "./ReviewPage";
import { useText } from "./useText";

const ROLES = ["DEDUPE_REVIEWER"];

const isReviewer = () => Digit.Utils.didEmployeeHasAtleastOneRole(ROLES);

export const DedupeModule = ({ stateCode }) => {
  const text = useText();
  const { isLoading } = Digit.Services.useStore({
    stateCode,
    moduleCode: ["dedupe"],
    language: Digit.StoreData.getCurrentLanguage(),
    modulePrefix: "hcm",
  });
  if (!isReviewer()) return <p role="alert">{text("DEDUPE_ERROR_NO_ROLE")}</p>;
  return isLoading ? <Loader variant="PageLoader" className="digit-center-loader" /> : <ReviewPage />;
};

export const DedupeCard = () => {
  const text = useText();
  if (!isReviewer()) return null;
  return (
    <EmployeeModuleCard
      Icon="People"
      moduleName={text("DEDUPE_CARD")}
      kpis={[]}
      links={[{ label: text("DEDUPE_REVIEW"), link: `/${window?.contextPath}/employee/dedupe`, roles: ROLES }]}
      className="microplan-employee-module-card"
    />
  );
};

export const initDedupeComponents = () => {
  Object.entries({ DedupeModule, DedupeCard }).forEach(([key, value]) => {
    Digit.ComponentRegistryService.setComponent(key, value);
  });
};
