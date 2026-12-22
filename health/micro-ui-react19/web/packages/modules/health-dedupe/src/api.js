const path = () => window?.globalConfigs?.getConfig("DEDUPE_CONTEXT_PATH") || "dedupe";

const call = (action, body) =>
  Digit.CustomService.getResponse({
    url: `/${path()}/v1/link/${action}`,
    useCache: false,
    method: "POST",
    userService: true,
    // The gateway reads the tenant from here to check the role.
    params: { tenantId: Digit.ULBService.getCurrentTenantId() },
    body,
  });

export const PAGE_SIZE = 20;

export const searchLinks = async (status, page) => {
  const answer = await call("_search", { status, limit: PAGE_SIZE, offset: page * PAGE_SIZE });
  return { links: answer?.Links || [], total: answer?.TotalCount || 0 };
};

/** One result for each link: { linkId, status } or { linkId, code, message }. */
export const decideLinks = async (linkIds, action, note) => {
  const answer = await call("_decide", { linkIds, action, note: note || undefined });
  return answer?.Results || [];
};

export const errorCode = (error) => error?.response?.data?.Errors?.[0]?.code;
