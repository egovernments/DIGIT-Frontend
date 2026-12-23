import React, { useEffect, useState, lazy, Suspense } from "react";
import ReactDOM from "react-dom/client";
import { Hooks } from "@egovernments/digit-ui-libraries";
import { initLibraries } from "@egovernments/digit-ui-libraries";
import { Loader } from "@egovernments/digit-ui-components";

window.Digit = window.Digit || {};
window.Digit.Hooks = Hooks;

// Lazy load the core module
const DigitUILazy = lazy(() => import("@egovernments/digit-ui-module-core").then((module) => ({ default: module.DigitUI })));

// Enabled modules for console variant.
const enabledModules = ["assignment", "Workbench", "Utilities", "Campaign", "DSS", "PGR", "HRMS", "Dedupe"];

const initTokens = (stateCode) => {
  const userType = window.sessionStorage.getItem("userType") || process.env.REACT_APP_USER_TYPE || "EMPLOYEE";
  const token = window.localStorage.getItem("token") || process.env[`REACT_APP_${userType}_TOKEN`];

  const citizenInfo = window.localStorage.getItem("Citizen.user-info");
  const citizenTenantId = window.localStorage.getItem("Citizen.tenant-id") || stateCode;
  const employeeInfo = window.localStorage.getItem("Employee.user-info");
  const employeeTenantId = window.localStorage.getItem("Employee.tenant-id");

  const userTypeInfo = userType === "CITIZEN" || userType === "QACT" ? "citizen" : "employee";
  window.Digit.SessionStorage.set("user_type", userTypeInfo);
  window.Digit.SessionStorage.set("userType", userTypeInfo);

  if (userType !== "CITIZEN") {
    window.Digit.SessionStorage.set("User", {
      access_token: token,
      info: userType !== "CITIZEN" ? JSON.parse(employeeInfo) : citizenInfo,
    });
  }

  window.Digit.SessionStorage.set("Citizen.tenantId", citizenTenantId);

  if (employeeTenantId && employeeTenantId.length) {
    window.Digit.SessionStorage.set("Employee.tenantId", employeeTenantId);
  }
};

const initDigitUI = () => {
  window.contextPath = window?.globalConfigs?.getConfig("CONTEXT_PATH") || "console";
  const stateCode = window?.globalConfigs?.getConfig("STATE_LEVEL_TENANT_ID") || "mz";

  const root = ReactDOM.createRoot(document.getElementById("root"));
  root.render(<MainApp stateCode={stateCode} enabledModules={enabledModules} />);
};

const MainApp = ({ stateCode, enabledModules }) => {
  const [isReady, setIsReady] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    initLibraries().then(async () => {
      try {
        // Every module named in enabledModules has to be registered here too -
        // listing it alone only exposes the route, with nothing behind it.
        const [campaignModule, workbenchModule, dssModule, pgrModule, hrmsModule, dedupeModule] = await Promise.all([
          import(/* webpackChunkName: "campaign-manager" */ "@egovernments/digit-ui-module-campaign-manager"),
          import(/* webpackChunkName: "workbench" */ "@egovernments/digit-ui-module-workbench"),
          import(/* webpackChunkName: "health-dss" */ "@egovernments/digit-ui-module-health-dss"),
          import(/* webpackChunkName: "pgr" */ "@egovernments/digit-ui-module-health-pgr"),
          import(/* webpackChunkName: "health-hrms" */ "@egovernments/digit-ui-module-health-hrms"),
          import(/* webpackChunkName: "health-dedupe" */ "@egovernments/digit-ui-module-health-dedupe"),
        ]);

        if (campaignModule?.initCampaignComponents) {
          campaignModule.initCampaignComponents();
        }
        if (workbenchModule?.initWorkbenchComponents) {
          workbenchModule.initWorkbenchComponents();
        }
        if (dssModule?.initDSSComponents) {
          dssModule.initDSSComponents();
        }
        if (pgrModule?.initPGRComponents) {
          pgrModule.initPGRComponents();
        }
        if (hrmsModule?.initHRMSComponents) {
          hrmsModule.initHRMSComponents();
        }
        if (dedupeModule?.initDedupeComponents) {
          dedupeModule.initDedupeComponents();
        }
      } catch (error) {
        console.log("Error loading modules:", error);
      }
      setIsReady(true);
    });
  }, []);

  useEffect(() => {
    if (!isReady) return;
    initTokens(stateCode);
    setLoaded(true);
  }, [stateCode, isReady]);

  if (!loaded) {
    return <Loader page={true} variant={"PageLoader"} />;
  }

  return (
    <Suspense fallback={<Loader page={true} variant={"PageLoader"} />}>
      {window.Digit && (
        <DigitUILazy stateCode={stateCode} enabledModules={enabledModules} allowedUserTypes={["employee"]} defaultLanding="employee" />
      )}
    </Suspense>
  );
};

initDigitUI();