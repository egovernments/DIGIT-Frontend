// App configuration — replaces the globalConfigs file a deployment used to inject.
//
// digit-ui-libraries, digit-ui-module-core and our own modules all read settings through
// window.globalConfigs.getConfig(key), so that function stays; only where its values come from
// changes:
//   - From the URL the user opened (needed before anything can be fetched):
//       KEYCLOAK_URL   <origin>/keycloak
//       CONTEXT_PATH   first path segment
//       STATE_LEVEL_TENANT_ID  DEFAULT_TENANT here; index.js answers it from the URL tenant /
//                      signed-in realm first (tenantAwareStateTenant)
//       MDMS_*_CONTEXT_PATH  the MDMS route itself — needed to read the config below. Environments
//                      expose it as mdms-v2 (usual) or egov-mdms-service: the record's own
//                      MDMS_CONTEXT_PATH wins, else the route that answered, else mdms-v2.
//   - Everything else: the tenant's MDMS record (SCHEMA_CODE), loaded by loadAppConfig() before
//     the app renders. A key the record doesn't have returns undefined, as the old file did for
//     keys it didn't define.
//
// This module must be imported before anything that reads getConfig (first import in index.js).

// Used when the URL carries no tenant (e.g. /digit-studio/employee). Temporary until product
// decides how a tenant-less URL should behave.
export const DEFAULT_TENANT = "STUDIO";
export const SCHEMA_CODE = "env.GlobalConfig";
// MDMS routes an environment may expose, in the order they are tried (signed-in read).
const MDMS_ROUTES = ["mdms-v2", "egov-mdms-service"];
let detectedMdmsRoute = null;
// Before sign-in 3.0's gateway refuses MDMS reads; public-service-init serves allow-listed masters.
const PUBLIC_MDMS = "/public-service-init/v1/public/mdms/v2";

const readEnv = (read) => {
  try {
    return read();
  } catch (e) {
    return undefined;
  }
};
const isLocalDev = readEnv(() => process.env.NODE_ENV) === "development";

// Local dev runs on localhost, which has no /keycloak, so .env's REACT_APP_KEYCLOAK_URL is used
// there. Deployed builds always use the host the user opened.
const keycloakUrl = () =>
  (isLocalDev && readEnv(() => process.env.REACT_APP_KEYCLOAK_URL)) || `${window.location.origin}/keycloak`;
const contextPath = () => window.location.pathname.split("/").filter(Boolean)[0] || "digit-studio";

// Values worked out from the URL at call time (the URL can change without a reload).
const DERIVED = {
  KEYCLOAK_URL: keycloakUrl,
  CONTEXT_PATH: contextPath,
  STATE_LEVEL_TENANT_ID: () => DEFAULT_TENANT,
  MDMS_CONTEXT_PATH: () => mdmsRoute(),
  MDMS_V1_CONTEXT_PATH: () => mdmsRoute(),
  MDMS_V2_CONTEXT_PATH: () => mdmsRoute(),
  // Read at startup, before the MDMS record loads (index.js's tenant-from-URL and citizen
  // routing set themselves up only when it's on), so it can't wait for MDMS: on unless the
  // record says otherwise. Without this a non-default tenant (e.g. STUDIOB) fell back to
  // DEFAULT_TENANT everywhere.
  KEYCLOAK_ENABLED: () => {
    const configured = mdmsConfig.KEYCLOAK_ENABLED;
    return configured === undefined || configured === null ? true : configured;
  },
};

let mdmsConfig = {};
const mdmsRoute = () => mdmsConfig.MDMS_CONTEXT_PATH || detectedMdmsRoute || MDMS_ROUTES[0];

const getConfig = (key) => (key in DERIVED ? DERIVED[key]() : mdmsConfig[key]);

// Replaces any globalConfigs a deployment still injects, so stale per-environment values
// (e.g. a Keycloak URL for another host) can't leak in.
window.globalConfigs = { getConfig };

const storedToken = () => {
  try {
    return window.localStorage.getItem("Employee.token") || window.localStorage.getItem("Citizen.token") || null;
  } catch (e) {
    return null;
  }
};

const readRecord = async (url, headers) => {
  const response = await fetch(url, { headers });
  if (!response.ok) {
    const error = new Error(`${SCHEMA_CODE}: HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  const records = ((await response.json())?.mdms || []).filter((r) => r?.isActive !== false);
  return records[0]?.data || null;
};

// Signed-in read: tries each MDMS route; a 404 means "not this route", anything else answers.
const readSignedIn = async (params, headers) => {
  for (const route of MDMS_ROUTES) {
    try {
      const data = await readRecord(`/${route}/v2?${params}`, headers);
      detectedMdmsRoute = route;
      return data;
    } catch (error) {
      if (error.status !== 404) {
        detectedMdmsRoute = route;
        return null;
      }
    }
  }
  return null;
};

// Loads the tenant's config record. Signed in: the normal MDMS read; otherwise (or if the stored
// token is rejected) the public read. Never throws — on failure the app starts with only the
// URL-derived values and logs why.
export const loadAppConfig = async (tenantId) => {
  const params = new URLSearchParams({ schemaCode: SCHEMA_CODE, isActive: "true" });
  const token = storedToken();
  try {
    let data = null;
    if (token) {
      data = await readSignedIn(params, {
        "X-Tenant-ID": tenantId,
        "X-Client-ID": "digit-studio",
        Authorization: `Bearer ${token}`,
      });
    }
    if (!data) {
      params.set("tenantId", tenantId);
      data = await readRecord(`${PUBLIC_MDMS}?${params}`, { "X-Tenant-ID": tenantId });
    }
    if (!data) throw new Error(`${SCHEMA_CODE}: no record for tenant ${tenantId}`);
    mdmsConfig = data;
  } catch (error) {
    console.error("[app-config] could not load config from MDMS:", error);
  }
};

export default getConfig;
