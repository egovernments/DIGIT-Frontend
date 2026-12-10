import { useQuery } from "@tanstack/react-query";
import { CAMPAIGN_TEMPLATE_SCHEMA_CODE } from "../utils/campaignTemplate";

const useCampaignTemplateSearch = ({ state }) => {
  const tenantId = Digit?.ULBService?.getCurrentTenantId();
  const searchForm = state?.searchForm || {};

  const templateName = (searchForm.templateName || "").trim().toLowerCase();

  const campaignType = searchForm.campaignType;
  const campaignTypeCode = Array.isArray(campaignType)
    ? campaignType?.[0]?.code
    : campaignType?.code || (typeof campaignType === "string" ? campaignType : "");

  const disease = searchForm.disease;
  const diseaseCode = Array.isArray(disease)
    ? disease?.[0]?.code
    : disease?.code || (typeof disease === "string" ? disease : "");

  const filters = {};
  if (campaignTypeCode) filters.projectTypeCode = campaignTypeCode;
  if (diseaseCode) filters.diseaseCode = diseaseCode;

  const mdmsContextPath = window?.globalConfigs?.getConfig("MDMS_V2_CONTEXT_PATH") || "mdms-v2";

  const { data, isLoading, isFetching, refetch, error } = useQuery({
    queryKey: ["campaignTemplateSearch", tenantId, campaignTypeCode, diseaseCode],
    queryFn: async () => {
      const response = await Digit.CustomService.getResponse({
        url: `/${mdmsContextPath}/v2/_search`,
        body: {
          MdmsCriteria: {
            tenantId,
            schemaCode: CAMPAIGN_TEMPLATE_SCHEMA_CODE,
            limit: 10000,
            isActive: true,
            ...(Object.keys(filters).length > 0 && { filters }),
          },
        },
        params: { tenantId },
      });
      return response;
    },
    staleTime: 0,
    cacheTime: 0,
  });

  const allTemplates = data?.mdms || [];
  const filteredTemplates = templateName
    ? allTemplates.filter((item) => (item?.data?.name || "").toLowerCase().includes(templateName))
    : allTemplates;

  // The results table pages through the API: it sends limit/offset in state.tableForm and renders
  // every row it is given. All templates are fetched above so the name search can run here, so
  // the requested page has to be cut out here too, after the name filter. totalCount stays the
  // full filtered count, which the footer uses for "1-5 of 13" and the next-page button.
  const pageLimit = Number(state?.tableForm?.limit) || 10;
  const pageOffset = Number(state?.tableForm?.offset) || 0;
  const pageTemplates = filteredTemplates.slice(pageOffset, pageOffset + pageLimit);

  return {
    data: { mdms: pageTemplates, totalCount: filteredTemplates.length },
    isLoading,
    isFetching,
    refetch,
    error,
    revalidate: () => {},
  };
};

export default useCampaignTemplateSearch;
