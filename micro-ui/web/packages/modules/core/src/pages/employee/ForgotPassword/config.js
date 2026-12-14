export const loginConfig = [
  {
    texts: {
      header: "CORE_COMMON_FORGOT_PASSWORD_LABEL",
      description: "ES_FORGOT_PASSWORD_DESC",
      submitButtonLabel: "CORE_COMMON_CONTINUE",
      backButtonLabel: "CORE_COMMON_BACK",
    },
    inputs: [
      {
        label: "CORE_COMMON_MOBILE_NUMBER",
        type: "mobileNumber",
        name: "mobileNumber",
        error: "ERR_HRMS_INVALID_MOBILE_NUMBER",
      },
      {
        label: "CORE_COMMON_CITY",
        type: "dropdown",
        name: "city",
        error: "ERR_HRMS_INVALID_CITY",
      },
    ]
  },
];
