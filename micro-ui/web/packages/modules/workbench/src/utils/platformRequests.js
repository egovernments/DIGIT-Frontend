/**
 * The MDMS and localization calls of the workbench, for the platform the app runs on.
 *
 * DIGIT 2.9 and DIGIT 3.0 have different routes for the same reads and writes. Each function here names one call and
 * gives its request for the platform in use: { digit3, url, method, params, body }. So a screen says which call it
 * makes, and the two forms of that call are next to each other. The app is on DIGIT 3.0 when its globalConfigs has
 * DIGIT_PLATFORM_VERSION: "3.0" (Digit.Utils.isDigit3, from @egovernments/digit-ui-libraries).
 *
 * A request is sent with the hooks and the function at the end of this file. A DIGIT 3.0 request (digit3: true) goes
 * through the library's DIGIT 3.0 sender (Digit3Request, useDigit3API, useDigit3Mutation); a 2.9 request goes through
 * the ones the workbench has always used (Request, useCustomAPIHook, useCustomAPIMutationHook).
 *
 * On DIGIT 3.0 the tenant and the user come from the login token, so tenantId is not sent.
 * The answers have the same lists on both platforms: SchemaDefinitions, mdms, messages.
 */

export const isDigit3 = () => Boolean(window?.Digit?.Utils?.isDigit3?.());

const mdmsPath = () => window?.globalConfigs?.getConfig("MDMS_V2_CONTEXT_PATH") || "mdms-v2";

/** Leaves out what has no value, so it is not sent as an empty parameter or field. */
const withValues = (values = {}) =>
  Object.fromEntries(Object.entries(values).filter(([name, value]) => name !== "undefined" && value !== undefined && value !== null && value !== ""));

/**
 * Schema definitions. Without codes: all of them, limit at a time.
 * DIGIT 3.0 takes one code per call, so only the first code is asked for.
 */
export const schemaSearchRequest = ({ tenantId, codes, limit, offset } = {}) =>
  isDigit3()
    ? { digit3: true, url: `/${mdmsPath()}/v1/schema`, method: "GET", params: withValues({ code: codes?.[0], limit, offset }) }
    : { digit3: false, url: `/${mdmsPath()}/schema/v1/_search`, method: "POST", params: {}, body: { SchemaDefCriteria: withValues({ tenantId, codes, limit, offset }) } };

/** A new schema definition. */
export const schemaCreateRequest = (SchemaDefinition) =>
  isDigit3()
    ? { digit3: true, url: `/${mdmsPath()}/v1/schema`, method: "POST", params: {}, body: { SchemaDefinition: { ...SchemaDefinition, tenantId: undefined } } }
    : { digit3: false, url: "/egov-mdms-service/schema/v1/_create", method: "POST", params: {}, body: JSON.stringify({ SchemaDefinition }) };

/**
 * Records of one master. filters are equalities on fields of the record's data.
 * DIGIT 3.0 gives 100 records unless a limit is given, and 1000 at most.
 */
export const mdmsSearchRequest = ({ tenantId, schemaCode, filters, uniqueIdentifiers, ids, isActive, limit, offset } = {}) =>
  isDigit3()
    ? {
        digit3: true,
        url: `/${mdmsPath()}/v2`,
        method: "GET",
        params: withValues({ ...withValues(filters), schemaCode, uniqueIdentifiers, ids, isActive, limit, offset }),
      }
    : {
        digit3: false,
        url: `/${mdmsPath()}/v2/_search`,
        method: "POST",
        params: {},
        body: { MdmsCriteria: withValues({ tenantId, schemaCode, filters, uniqueIdentifiers, ids, isActive, limit, offset }) },
      };

/** Where a record of the master is created or updated: the url and method, without a body. */
export const mdmsWriteRoute = (action, schemaCode) =>
  isDigit3()
    ? { digit3: true, url: `/${mdmsPath()}/v2`, method: action === "create" ? "POST" : "PUT" }
    : { digit3: false, url: `/${mdmsPath()}/v2/_${action}/${schemaCode}`, method: "POST" };

/** The body that creates or updates one record. DIGIT 3.0 takes a list, and the schema code in the record. */
export const mdmsWriteBody = (record, schemaCode) =>
  isDigit3() ? { Mdms: [{ ...record, schemaCode: record?.schemaCode || schemaCode, tenantId: undefined }] } : { Mdms: record };

/** Create or update of one record: route and body together. */
export const mdmsWriteRequest = (action, schemaCode, record) => ({ ...mdmsWriteRoute(action, schemaCode), params: {}, body: mdmsWriteBody(record, schemaCode) });

/** Messages of one module in one locale. DIGIT 3.0 takes one module per call. */
export const localizationSearchRequest = ({ tenantId, locale, module, codes } = {}) =>
  isDigit3()
    ? { digit3: true, url: `/localization/v3/messages`, method: "GET", params: withValues({ module, locale, codes }) }
    : { digit3: false, url: `/localization/messages/v1/_search`, method: "POST", params: withValues({ tenantId, locale, module, codes }), body: {} };

/** Where messages are created or updated: the url and method, without a body. */
export const localizationUpsertRoute = () =>
  isDigit3()
    ? { digit3: true, url: `/localization/v3/messages/upsert`, method: "PUT" }
    : { digit3: false, url: `/localization/messages/v1/_upsert`, method: "POST" };

/** The body that creates or updates messages. */
export const localizationUpsertBody = ({ tenantId, messages, ...others } = {}) => (isDigit3() ? { messages } : { tenantId, messages, ...others });

/*
 * Sending a request built above. The platform does not change while the page is open, so on every render a screen
 * runs the same one of the two hooks.
 */

/** Reads with the hook of the request's platform. Takes what the hook takes: the request, config, changeQueryName. */
export const usePlatformQuery = (request) => (request?.digit3 ? Digit.Hooks.useDigit3API(request) : Digit.Hooks.useCustomAPIHook(request));

/** Writes with the mutation hook of the route's platform. mutate({ params, body }) as before. */
export const usePlatformMutation = (route) => (route?.digit3 ? Digit.Hooks.useDigit3Mutation(route) : Digit.Hooks.useCustomAPIMutationHook(route));

/** Sends one request now, outside a hook. */
export const sendPlatformRequest = ({ digit3, url, method, params, body, ...others }) =>
  digit3 ? Digit.Digit3Request({ url, method, params, data: body }) : Digit.CustomService.getResponse({ url, method, params, body, ...others });
