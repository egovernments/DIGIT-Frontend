import React, { useState, useEffect, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { I18N_KEYS } from "../../../utils/i18nKeyConstants";
import { Dropdown, TextInput, Toast, Button, CardText, LabelFieldPair, Loader } from "@egovernments/digit-ui-components";
import { Link } from "react-router-dom";
import useCampaignStore from "../../../hooks/useCampaignStore";

const AddProducts = React.memo(({ 
  stref, 
  selectedDelivery, 
  selectedProducts, 
  projectConfig 
}) => {
  const { t } = useTranslation();
  const [products, setProducts] = useState([{
    key: 1,
    quantity: 1,
    value: null,
  }]);
  const [showToast, setShowToast] = useState(null);

  const tenantId = Digit.ULBService.getStateId();
  const [formStorageData, setFormStorageData] = useCampaignStore("HCM_CAMPAIGN_MANAGER_FORM_DATA", null);
  const sessionData = formStorageData;
  const searchParams = new URLSearchParams(location.search);
  const id = searchParams.get("id");
  const projectType = searchParams.get('projectType');

  // Fetch available products
   const {isLoading: isProductLoading , productList: productData} = Digit.Hooks.campaign.useProductList(tenantId, projectType);

  // Initialize products from selected products
  useEffect(() => {
    if (selectedProducts && selectedProducts.length > 0) {
      const updatedProducts = selectedProducts.map((selectedProduct, index) => ({
        key: index + 1,
        quantity: selectedProduct?.quantity || 1,
        value: {
          displayName: selectedProduct.name,
          id: selectedProduct?.value,
        },
        name: selectedProduct.name,
      }));
      setProducts(updatedProducts);
    }
  }, [selectedProducts]);

  // Update ref when products change
  useEffect(() => {
    if (stref) {
      stref.current = products;
    }
  }, [products, stref]);

  // Filter available options only exclude products currently selected in the popup
  const availableOptions = useMemo(() => {
    if (!productData) return [];

    const selectedProductIds = new Set(
      products.map(p => p.value?.id).filter(Boolean)
    );

    return productData.filter(item => !selectedProductIds.has(item.id));
  }, [productData, products]);

  const getOptionsForProduct = useCallback((currentProductKey) => {
    // Only exclude products selected in OTHER rows within this popup
    // This allows re-selecting a product that was previously in this row when editing
    const otherProductIds = new Set(
      products
        .filter(p => p.key !== currentProductKey && p.value?.id)
        .map(p => p.value.id)
    );

    return productData?.filter(item =>
      !otherProductIds.has(item.id)
    ) || [];
  }, [productData, products]);

  const addProduct = useCallback(() => {
    setProducts(prevState => [
      ...prevState,
      {
        key: prevState.length + 1,
        value: null,
        quantity: 1,
      },
    ]);
  }, []);

  const deleteProduct = useCallback((productToDelete) => {
    setProducts(prevState => {
      const filtered = prevState.filter(p => p.key !== productToDelete.key);
      return filtered.map((product, index) => ({ 
        ...product, 
        key: index + 1 
      }));
    });
  }, []);

  const updateQuantity = useCallback((productKey, value) => {
    const numValue = value?.target?.value ? Number(value.target.value) : value;
    
    if (numValue === 0 || numValue > 10 || isNaN(numValue)) {
      return;
    }

    setProducts(prevState =>
      prevState.map(product =>
        product.key === productKey
          ? { ...product, quantity: numValue }
          : product
      )
    );
  }, []);

  const updateProductValue = useCallback((productKey, newValue) => {
    setProducts(prevState =>
      prevState.map(product =>
        product.key === productKey
          ? { ...product, value: newValue }
          : product
      )
    );
  }, []);

  const updateSession = useCallback(() => {
    const oldSessionData = sessionData;
    const newData = {
      ...oldSessionData,
      HCM_CAMPAIGN_DELIVERY_DATA: {
        deliveryRule: [], // This would be populated from Redux store
      },
    };
    setFormStorageData(newData);
  }, [sessionData]);

  const closeToast = useCallback(() => {
    setShowToast(null);
  }, []);

  useEffect(() => {
    if (showToast) {
      const timer = setTimeout(closeToast, 5000);
      return () => clearTimeout(timer);
    }
  }, [showToast, closeToast]);

  const canAddMore = availableOptions.length > 0;

  // Hold the popup's height while the product list loads - a bare Loader collapsed to nothing,
  // so the spinner was easy to miss entirely while waiting on /product/v1/_search
  if (isProductLoading) {
    return (
      <div className="add-resource-wrapper" style={{ display: "flex", alignItems: "center", justifyContent: "center", minHeight: "8rem" }}>
        <Loader />
      </div>
    );
  }


  return (
    <div className="add-resource-wrapper">
      {products.map((product, index) => {
        const optionsForThisProduct = getOptionsForProduct(product.key);
        
        return (
          <div key={product.key} className="add-resource-container">
            <div className="header-container">
              <CardText>
                {t(I18N_KEYS.PAGES.CAMPAIGN_RESOURCE)} {index + 1}
              </CardText>
              {products.length > 1 && (
                <Button
                  icon="Delete"
                  label={t(I18N_KEYS.COMMON.DELETE)}
                  title={t(I18N_KEYS.COMMON.DELETE)}
                  onClick={() => deleteProduct(product)}
                  variation="link"
                />
              )}
            </div>
            
            <div className="add-resource-label-field-container">
              <LabelFieldPair style={{ display: "grid", gap: "4px" }}>
                {/* <label>{t(I18N_KEYS.PAGES.CAMPAIGN_ADD_PRODUCTS_LABEL)}</label> */}
                <Dropdown
                  t={t}
                  ariaLabel={t(I18N_KEYS.PAGES.CAMPAIGN_ADD_PRODUCTS_LABEL)}
                  style={{ width: "100%", minWidth: "100%", marginBottom: 0 }}
                  className="form-field"
                  selected={product?.value}
                  disable={false}
                  isMandatory
                  option={optionsForThisProduct}
                  select={(value) => updateProductValue(product.key, value)}
                  optionKey="displayName"
                  isSearchable={true}
                  optionCardStyles={{maxHeight:"20vh"}}
                  label={t(I18N_KEYS.PAGES.CAMPAIGN_ADD_PRODUCTS_LABEL)}
                  showLabel
                  populators={{
                      "alignFieldPairVertically":true
                  }}
                />
              </LabelFieldPair>
              
              {!projectConfig?.productCountHide && (
                <LabelFieldPair style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "flex-start",
                  gap: "4px"
                }}>
                  <TextInput
                    type="numeric"
                    ariaLabel={t(I18N_KEYS.COMPONENTS.CAMPAIGN_COUNT_LABEL)}
                    value={product?.quantity}
                    onChange={(value) => updateQuantity(product.key, value)}
                    label={t(I18N_KEYS.COMPONENTS.CAMPAIGN_COUNT_LABEL)}
                    showLabel
                    populators={{
                      "alignFieldPairVertically":true
                    }}
                  />
                </LabelFieldPair>
              )}
            </div>
          </div>
        );
      })}
      
      {canAddMore && (
        <Button
          variation="secondary"
          label={t(I18N_KEYS.PAGES.CAMPAIGN_PRODUCTS_MODAL_SECONDARY_ACTION)}
          title={t(I18N_KEYS.PAGES.CAMPAIGN_PRODUCTS_MODAL_SECONDARY_ACTION)}
          className="add-rule-btn hover"
          icon="AddIcon"
          onClick={addProduct}
        />
      )}
      
      <div
        style={{
          display: "flex",
          alignItems: "baseline",
          justifyContent: "center",
          gap: "1rem",
          marginTop: "1rem",
          marginBottom: "1rem"
        }}
      >
        <p>{t(I18N_KEYS.PAGES.CAMPAIGN_NEW_PRODUCT_TEXT)}</p>
        <span className="link" onClick={updateSession}>
          <Link
            to={{
              pathname: `/${window.contextPath}/employee/campaign/add-product`,
              search: window.location.search, // Pass the query string directly
              state: {
                returnPath: window.location.pathname + window.location.search,
                campaignId: id || new URLSearchParams(window.location.search).get('id'),
                campaignNumber: new URLSearchParams(window.location.search).get('campaignNumber'),
                urlParams: window.location.search,
                projectType: projectConfig?.projectType || projectConfig?.code,
              },
            }}
            id={"add-new-resource-popup"}
            style={{ padding: "0.188rem 0" }}
          >
            {t(I18N_KEYS.COMPONENTS.ES_CAMPAIGN_ADD_PRODUCT_LINK)}
          </Link>
        </span>
      </div>
      
      {showToast && (
        <Toast
          type={showToast?.key === "error" ? "error" : showToast?.key === "info" ? "info" : showToast?.key === "warning" ? "warning" : "success"}
          label={t(showToast.label)}
          onClose={closeToast}
        />
      )}
    </div>
  );
});

export default AddProducts;