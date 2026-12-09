import { schemaSearchRequest, usePlatformQuery } from "../utils/platformRequests";
const usePureSchemaDefinition = () => {
    const { moduleName, masterName } = Digit.Hooks.useQueryParams();
    const tenantId = Digit.ULBService.getCurrentTenantId();
    const reqCriteria = {
        ...schemaSearchRequest({ tenantId, codes: [`${moduleName}.${masterName}`] }),
        config: {
            enabled: moduleName && masterName && true,
            select: (data) => {
                return data?.SchemaDefinitions?.[0] || {};
            },
        },
        changeQueryName: 'schema-bulk',
    };

    const { isLoading, data: schema } = usePlatformQuery(reqCriteria);
    return { isLoading, pureSchemaDefinition: schema?.definition };
};

export default usePureSchemaDefinition;
