import React, { useId, useRef, useState } from "react";
import { InfoOutline } from "@egovernments/digit-ui-svg-components";
import ReactDOM from "react-dom";
// import { TooltipWrapper } from "@egovernments/digit-ui-components";

const Tooltip = ({ content, position, align, id }) => {
  if (!position) return null;

  const style = {
    position: "fixed",
    top: position.top + 8, // 8px below icon
    // By default the tooltip sits at the right edge of the screen, which suits the side panel.
    // Pass align="left" to put it under the icon instead.
    ...(align === "left" ? { left: position.left } : { right: "1rem" }),
    width: "20rem",
    maxWidth: 300,
    backgroundColor: "#333",
    color: "white",
    padding: "8px 12px",
    borderRadius: 4,
    boxShadow: "0 4px 12px rgba(0,0,0,0.3)",
    pointerEvents: "none",
    fontSize: 14,
    whiteSpace: "normal",
    zIndex: 9999999,
  };

  return ReactDOM.createPortal(
    <div className="tooltip-content with-arrow dark" style={style} id={id} role="tooltip">
      {content}
    </div>,
    document.body
  );
};

const ConsoleTooltip = ({ className = "", toolTipContent, placement = "right-end", iconFill = "#787878", style, align }) => {
  const [tooltipPos, setTooltipPos] = useState(null);
  const iconRef = useRef(null);

  const showTooltip = () => {
    if (!iconRef.current) return;
    const rect = iconRef.current.getBoundingClientRect();
    setTooltipPos({ top: rect.bottom, left: rect.left });
  };

  const hideTooltip = () => {
    setTooltipPos(null);
  };

  const tooltipId = `console-tooltip-${useId()}`;
  const contentIsText = typeof toolTipContent === "string" && toolTipContent.trim() !== "";

  return (
    <div className="app-config-drawer-subheader-tooltip">
      {/* Keyboard users can reach the icon with Tab: the tooltip shows on focus and hides on blur
          or Escape, the same as hover does for mouse users. Screen readers read the tooltip text
          as the icon's name. */}
      <span
        ref={iconRef}
        onMouseEnter={showTooltip}
        onMouseLeave={hideTooltip}
        onFocus={showTooltip}
        onBlur={hideTooltip}
        onKeyDown={(e) => {
          if (e.key === "Escape") hideTooltip();
        }}
        tabIndex={0}
        role="button"
        aria-label={contentIsText ? toolTipContent : undefined}
        // Non-text content can't be a name, so link it as a description while it is shown.
        aria-describedby={!contentIsText && tooltipPos ? tooltipId : undefined}
        style={{ cursor: "pointer", display: "inline-flex", alignItems: "center", marginLeft: 8,...style }}
        className={`icon-wrapper ${className}`}
      >
        <InfoOutline fill={iconFill} width={"20px"} height={"20px"} />
      </span>

      {/* Tooltip Portal */}
      <Tooltip content={toolTipContent} position={tooltipPos} align={align} id={tooltipId} />
    </div>
  );
  // return (
  //   <span className={`icon-wrapper ${className ? className : ""}`}>
  //     <TooltipWrapper content={toolTipContent} placement={placement} children={<InfoOutline fill={iconFill} width={"20px"} height={"20px"} />} />
  //   </span>
  // );
};

export default ConsoleTooltip;
