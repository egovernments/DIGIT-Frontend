/**
 * Lets webpack 4 bundle pdfjs-dist 4.x.
 *
 * pdfjs-dist is pinned to 4.4.168 (resolutions in package.json) to fix CVE-2024-4367. Versions 4.x
 * are published already bundled by webpack 5, so each file declares its own top-level
 * __webpack_require__, __webpack_exports__, __webpack_modules__ and __webpack_module_cache__.
 *
 * This build uses webpack 4, which wraps every module in
 * function (module, __webpack_exports__, __webpack_require__) and calls
 * __webpack_require__.r(__webpack_exports__) inside it. pdf.js's own declarations hide those
 * parameters, so the call reaches pdf.js's function, which has no .r. The app then stops at start-up
 * with "TypeError: i.r is not a function" and shows a blank page.
 *
 * Renaming pdf.js's copies gives webpack 4 its own names back. Only these four names appear in
 * pdf.js, and never inside a string, so the whole-word rename changes nothing else. Webpack 5 does
 * this renaming by itself, which is why the react19 builds do not need it.
 */
module.exports = function pdfjsWebpack4Loader(source) {
  return source.replace(/\b__webpack_(require|exports|modules|module_cache)__\b/g, "__pdfjs_$1__");
};
