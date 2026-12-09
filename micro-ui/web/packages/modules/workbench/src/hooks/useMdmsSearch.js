import { isDigit3, mdmsSearchRequest, usePlatformQuery } from "../utils/platformRequests";

/**
 * The search of the MDMS search screen, for InboxSearchComposer (config: customHookName "workbench.useMdmsSearch").
 *
 * The screen's config and its preProcess build the 2.9 search: a POST with MdmsCriteria in the body. On 2.9 that is
 * sent as it is. On DIGIT 3.0 the same criteria (schema code, filters, isActive, limit, offset) are sent as the
 * DIGIT 3.0 search, a GET by schema code. Both answer with { mdms: [...] }.
 */
const useMdmsSearch = (criteria) =>
  usePlatformQuery(
    isDigit3()
      ? { ...mdmsSearchRequest(criteria?.body?.MdmsCriteria), config: criteria?.config, changeQueryName: criteria?.changeQueryName }
      : criteria
  );

export default useMdmsSearch;
