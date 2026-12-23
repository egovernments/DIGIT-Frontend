import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { MESSAGES } from "./messages";

/** Localization message if there is one, else the English text of this module. Other codes stay as they are. */
export const useText = () => {
  const { t, i18n } = useTranslation();
  return useCallback(
    (code, values = {}) => {
      const text = i18n.exists(code) ? t(code) : MESSAGES[code] ?? code;
      return Object.entries(values).reduce((s, [key, value]) => s.replaceAll(`{{${key}}}`, String(value)), text);
    },
    [t, i18n]
  );
};
