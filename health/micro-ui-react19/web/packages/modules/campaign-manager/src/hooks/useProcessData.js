import axios from 'axios';
import * as XLSX from 'xlsx';
import { baseTimeOut } from '../configs/baseTimeOut';
export const useProcessData = async (data, hierarchyType, type, tenantId, id, baseTimeOut, additionalDetails = {}) => {
    let Error = {
        isError: false,
        error: {},
    };
    let response;
    try {
        // For unified-console-validation and attendanceRegisterValidation, use different API and referenceId instead of campaignId
        const isUnifiedConsole = type === "unified-console-validation";
        const isAttendanceRegister = type === "attendanceRegister-validation" || type === "attendanceRegisterAttendee-validation";
        const useExcelIngestion = isUnifiedConsole || isAttendanceRegister;
        const resourceDetails = {
            type,
            hierarchyType: hierarchyType,
            tenantId: Digit.ULBService.getCurrentTenantId(),
            fileStoreId: data?.[0]?.filestoreId,
            additionalDetails: additionalDetails,
        };

        if (useExcelIngestion) { //TODO CHECK
            resourceDetails.locale = Digit?.SessionStorage?.get("locale") || Digit?.SessionStorage.get("initData")?.selectedLanguage || Digit?.Utils?.getDefaultLanguage();
            if (type === "attendanceRegisterAttendee-validation") {
                resourceDetails.type = "attendanceRegisterAttendee-validation";
                resourceDetails.referenceId = additionalDetails?.registerId || id;
                resourceDetails.referenceType = "attendanceRegister";
            } else if (type === "attendanceRegister-validation") {
                resourceDetails.type = "attendanceRegister-validation";
                resourceDetails.referenceId = id;
                resourceDetails.referenceType = "campaign";
            } else {
                resourceDetails.referenceId = id;
                resourceDetails.referenceType = "campaign";
            }
        } else {
            resourceDetails.campaignId = id;
        }

        const apiUrl = useExcelIngestion
            ? "/excel-ingestion/v1/data/process/_validation"
            : "/project-factory/v2/data/_process";

        const responseTemp = await Digit.CustomService.getResponse({
            url: apiUrl,
            body: {
                ResourceDetails: resourceDetails,
            },
        });
        response = responseTemp;

    } catch (error) {
        if (error?.response && error?.response?.data) {
            const errorMessage = error?.response?.data?.Errors?.[0]?.message;
            const errorDescription = error?.response?.data?.Errors?.[0]?.description;
            if (errorDescription) {
                Error.error = `${errorMessage} : ${errorDescription}`;
                Error.isError = true;
                return Error;
            } else {
                Error = { error: String(error.message) };
                Error.isError = true;
                return Error;
            }
        }
    }

    let searchResponse;
    let status = "inprogress";
    const baseDelay = baseTimeOut?.baseTimeout?.[0]?.baseTimeOut;
    const maxTime = baseTimeOut?.baseTimeout?.[0]?.maxTime;
    let retryInterval = 2000;

    // For unified-console and attendanceRegister, use different search API and response structure
    const isUnifiedConsole = type === "unified-console-validation";
    const isAttendanceRegister = type === "attendanceRegister-validation" || type === "attendanceRegisterAttendee-validation";
    const useExcelIngestion = isUnifiedConsole || isAttendanceRegister;
    const searchUrl = useExcelIngestion
        ? "/excel-ingestion/v1/data/process/_search"
        : "/project-factory/v1/data/_search";

    // Get the ID from the response - different field for excel-ingestion 
    const processId = useExcelIngestion
        ? response?.ProcessResource?.id
        : response?.ResourceDetails?.id;

    await new Promise((resolve) => setTimeout(resolve, retryInterval));

    // Retry until a response is received
    // For unified-console, status can be "pending" instead of "inprogress"
    const isStatusPending = (s) => s === "inprogress" || s === "pending";

    while (isStatusPending(status)) {
        try {
            if (useExcelIngestion) {
                searchResponse = await Digit.CustomService.getResponse({
                    url: searchUrl,
                    body: {
                        ProcessingSearchCriteria: {
                            tenantId: tenantId,
                            ids: [processId],
                            limit: 5,
                            offset: 0,
                        },
                    },
                });
                status = searchResponse?.ProcessingDetails?.[0]?.status;
            } else {
                searchResponse = await Digit.CustomService.getResponse({
                    url: searchUrl,
                    body: {
                        SearchCriteria: {
                            id: [processId],
                            tenantId: tenantId,
                            type,
                        },
                    },
                });
                status = searchResponse?.ResourceDetails?.[0]?.status;
            }

            if (isStatusPending(status)) {
                await new Promise((resolve) => setTimeout(resolve, retryInterval));
            }
            else if(!status){
                status = "inprogress";
                await new Promise((resolve) => setTimeout(resolve, retryInterval));
            }
        } catch (error) {
            console.error("Error while fetching data:", error);
            // Wait before retrying, so a failing request does not turn into a tight loop.
            await new Promise((resolve) => setTimeout(resolve, retryInterval));
        }
    }
    if (Error.isError) {
        return Error;
    }
    return useExcelIngestion
        ? searchResponse?.ProcessingDetails?.[0]
        : searchResponse?.ResourceDetails?.[0];
};
