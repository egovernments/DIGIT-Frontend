import React, { useContext, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Card, Loader } from "@egovernments/digit-ui-components";
import FilterContext from "../FilterContext";

// Card colour rules: descriptionParams.colorRules = [{ target: "value" | "description" | "<paramName>", type, valuePath, ranges | color }]
const COLOR_RULES_PARAM = "colorRules";
const PARAM_MARKER = "\u0001";

const toNumberOrNull = (raw) => {
  if (raw === undefined || raw === null || raw === "") return null;
  const num = typeof raw === "number" ? raw : Number(String(raw).replace(/,/g, ""));
  return Number.isFinite(num) ? num : null;
};

const matchesRange = (range, value) => {
  if (value === null) return false;
  if (range.lte != null && value > range.lte) return false;
  if (range.lt != null && value >= range.lt) return false;
  if (range.gte != null && value < range.gte) return false;
  if (range.gt != null && value <= range.gt) return false;
  return true;
};

const evaluateColorRule = (rule, lookup, fallbackValue) => {
  if (rule.type === "constant") return rule.color || undefined;
  const value = toNumberOrNull(rule.valuePath ? lookup(rule.valuePath) : fallbackValue);
  const match = (Array.isArray(rule.ranges) ? rule.ranges : []).find((r) => r && r.color && matchesRange(r, value));
  return match?.color;
};

const resolveCardColors = (rules, lookup, cardValue, params) => {
  const colors = {};
  (Array.isArray(rules) ? rules : [rules]).forEach((rule) => {
    if (!rule || typeof rule !== "object" || !rule.target || colors[rule.target]) return;
    const fallbackValue = rule.target === "value" ? cardValue : params?.[rule.target];
    const color = evaluateColorRule(rule, lookup, fallbackValue);
    if (color) colors[rule.target] = color;
  });
  return colors;
};

/**
 * Renders the User Activity summary cards (Total Field Workers, Online Now, Records Today, Sync Warnings).
 * Follows the same pattern as MetricChart — receives visualizer config, calls useGetChartV2, renders data.
 *
 * @param {Object} props.data - The visualizer config object from dashboard config (contains charts[])
 */
const UserActivityMetrics = ({ data }) => {
  const { t } = useTranslation();
  const { value } = useContext(FilterContext);
  const { campaignNumber } = Digit.Hooks.useQueryParams();
  
  const getValueFromPath = (obj, path) => {
    if (!obj || !path || typeof path !== "string") return undefined;
    const parts = path.split(".").map((p) => p.trim()).filter(Boolean);
    let cur = obj;
    for (let i = 0; i < parts.length; i++) {
      if (cur == null) return undefined;
      cur = cur[parts[i]];
    }
    return cur;
  };

  const formatCardValue = (raw, valueType) => {
    const type = (valueType || "").toString().toUpperCase();
    const rawStr = raw === undefined || raw === null ? "" : raw;
    const baseNum = typeof raw === "number" ? raw : Number(String(rawStr).replace(/,/g, ""));
    const safeNum = Number.isFinite(baseNum) ? baseNum : 0;

    if (type === "PERCENTAGE") {
      const fixed = Number(safeNum.toFixed(2));
      const formatted = Digit.Utils.dss.formatter(fixed, "number", "Unit", true, t);
      return `${formatted}%`;
    }

    return String(Digit.Utils.dss.formatter(safeNum, "number", "Unit", true, t));
  };

  // Round numeric description params to 2 decimals and format them like card values;
  // non-numeric params (text, null) are passed through unchanged.
  const formatDescriptionParams = (params) =>
    Object.fromEntries(
      Object.entries(params || {}).map(([key, raw]) => {
        const isNumeric =
          typeof raw === "number" || (typeof raw === "string" && raw.trim() !== "" && Number.isFinite(Number(raw.replace(/,/g, ""))));
        if (!isNumeric) return [key, raw];
        const num = typeof raw === "number" ? raw : Number(raw.replace(/,/g, ""));
        if (!Number.isFinite(num)) return [key, raw];
        return [key, String(Digit.Utils.dss.formatter(Number(num.toFixed(2)), "number", "Unit", true, t))];
      })
    );

  const renderDescription = (descKey, params, paramColors) => {
    if (!descKey) return "";
    const colouredKeys = Object.keys(paramColors).filter((k) => k in params);
    if (!colouredKeys.length) {
      const translated = t(descKey, params);
      return translated === descKey ? "" : translated;
    }
    const markedParams = { ...params };
    colouredKeys.forEach((k, i) => {
      markedParams[k] = `${PARAM_MARKER}${i}${PARAM_MARKER}`;
    });
    const translated = t(descKey, markedParams);
    if (translated === descKey) return "";
    const parts = translated.split(PARAM_MARKER);
    return parts.map((part, i) => {
      if (i % 2 === 0) {
        const text = i > 0 && part.startsWith("%") ? part.slice(1) : part;
        return text ? <React.Fragment key={i}>{text}</React.Fragment> : null;
      }
      const key = colouredKeys[Number(part)];
      const suffix = parts[i + 1]?.startsWith("%") ? "%" : "";
      return (
        <span key={i} style={{ color: paramColors[key], fontWeight: 700 }}>
          {params[key]}
          {suffix}
        </span>
      );
    });
  };

  const chart = data?.charts?.[0];
  const aggregationRequestDto = {
    visualizationCode: chart?.id ,
    visualizationType: chart?.chartType || "metric",
    queryType: "",
    requestDate: {
      ...value?.requestDate,
      startDate: value?.range?.startDate?.getTime(),
      endDate: value?.range?.endDate?.getTime(),
    },
    filters: { ...value?.filters, campaignNumber },
    moduleLevel: value?.moduleLevel,
    aggregationFactors: null,
  };

  const { isLoading, data: response } = Digit.Hooks.DSS.useGetChartV2(aggregationRequestDto);

  const rawResponse = useMemo(() => {
    const custom = response?.responseData?.customData || response?.customData || {};
    return custom?.rawResponse || {};
  }, [response]);

  const lookupRaw = (path) => (path in rawResponse ? rawResponse[path] : getValueFromPath(rawResponse, path));

  const cards = useMemo(() => {
    if (!response) return null;
    const rd = response?.responseData;
    const custom = rd?.customData || response?.customData || {};

    if (Array.isArray(custom?.cardsList) && custom.cardsList.length) {
      return custom.cardsList.map((c) => {
        if (!c) return c;
        if (c.value !== undefined && c.value !== null) return c;
        const v = getValueFromPath(rawResponse, c.valuePath);
        return { ...c, value: v };
      });
    }

    return [];
  }, [response]);

  if (isLoading) {
    return <Loader />;
  }

  if (!cards) return null;

  const columnsCount = Math.min(Array.isArray(cards) ? cards.length : 0, 5);

  const grid = (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: columnsCount > 0 ? `repeat(${columnsCount}, minmax(0, 1fr))` : "1fr",
        gap: "16px",
        width: "100%",
        alignItems: "stretch",
      }}
    >
      {cards.map((card, index) => {
        const labelKey = card?.labelKey || card?.label;
        const descKey = labelKey ? `${labelKey}_DESCRIPTION` : "";
        const { [COLOR_RULES_PARAM]: colorRules, ...rawParams } = card?.descriptionParams || {};
        const colors = resolveCardColors(colorRules, lookupRaw, card?.value, rawParams);
        const { value: valueRuleColor, description: descriptionColor, ...paramColors } = colors;
        const descriptionParams = formatDescriptionParams(rawParams);
        const description = renderDescription(descKey, descriptionParams, paramColors);
        const valueColor = valueRuleColor || card?.color || (index >= 3 ? "#C84C0E" : "#0B4B66");
        const value = formatCardValue(card?.value, card?.valueType);

        return (
          <Card key={card?.id || labelKey || index} style={{ borderRadius: "12px", minWidth: 0 }}>
            <div
              style={{
                fontSize: "14px",
                fontWeight: 700,
                color: "#505A5F",
                whiteSpace: "normal",
                wordBreak: "break-word",
                overflowWrap: "anywhere",
                lineHeight: "18px",
              }}
            >
              {labelKey ? t(labelKey) : ""}
            </div>
            <div style={{ fontSize: "32px", fontWeight: 700, color: valueColor }}>{value}</div>
            <div style={{ fontSize: "12px", color: descriptionColor || "#787878" }}>{description}</div>
          </Card>
        );
      })}
    </div>
  );

  // Optional row header: set "showHeader": "left" | "center" | "right" on the viz in MasterDashboardConfig
  if (!data?.showHeader || !data?.name) return grid;
  const headerAlign = ["left", "center", "right"].includes(data.showHeader) ? data.showHeader : "left";

  return (
    <div style={{ width: "100%" }}>
      <div style={{ fontSize: "16px", fontWeight: 700, color: "#0B0C0C", marginBottom: "12px", textAlign: headerAlign }}>{t(data.name)}</div>
      {grid}
    </div>
  );
};

export default UserActivityMetrics;
