import { isDigit3, localizationSearchRequest, sendPlatformRequest } from "./platformRequests";
const manageLocParams = ({searchForm,params}) => {
  
  const updatedParams = {
    ...params,
    codes:searchForm?.codes,
    module:searchForm?.module?.value,
    locale:searchForm?.locale?.value
  }
  for (const key in updatedParams) {
    if (updatedParams.hasOwnProperty(key) && !updatedParams[key]) {
      delete updatedParams[key];
    }
  }
  return updatedParams
}

const LocalisationSearchUtil = async ({ url, params, body, plainAccessRequest,state } ) => {
  
  
  const CustomService = Digit.CustomService
  const updatedParams = manageLocParams({...state,params})
  // The messages in the chosen locale and in the "default" locale: two reads of the same search.
  // DIGIT 3.0: GET /localization/v3/messages. 2.9: the route the screen's config names.
  const search = (searchParams) =>
    isDigit3()
      ? sendPlatformRequest(localizationSearchRequest(searchParams))
      : CustomService.getResponse({ url, params: searchParams, body, plainAccessRequest })
  const data = await search(updatedParams)

  const defaultData = await search({...updatedParams,locale:"default"})

  const updatedData = Digit?.Customizations?.['commonUiConfig']?.['SearchLocalisationConfig']?.combineData({
    data,
    defaultData,
  })

  return updatedData
}

export const LocalisationSearch = {
  fetchResults : async ({ url, params, body, plainAccessRequest,state }) => {

    try {
      const response = await LocalisationSearchUtil({ url, params, body, plainAccessRequest,state })
      return response
    } catch (error) {
      throw new Error(error?.response?.data?.Errors[0].message);
    }
  }
}