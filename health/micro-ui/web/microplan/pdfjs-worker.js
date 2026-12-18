/**
 * Serves the pdf.js worker from the app itself, for PDF previews in @cyntler/react-doc-viewer.
 *
 * react-doc-viewer points pdf.js at
 *   https://unpkg.com/pdfjs-dist@<version>/legacy/build/pdf.worker.min.js
 * pdfjs-dist 4.x (pinned to 4.4.168 for CVE-2024-4367) no longer publishes that file, only
 * pdf.worker.min.mjs, so the URL returns 404 and no PDF can be opened.
 *
 * - PdfjsWorkerPlugin copies the worker that belongs to the bundled pdf.js into the build output.
 *   pdf.js refuses a worker of any other version, so it has to be this exact file. It is saved with
 *   a .js extension because pdf.js starts it as a module worker, which needs a JavaScript MIME type,
 *   and nginx's default types may not cover .mjs.
 * - The loader replaces react-doc-viewer's unpkg URL with that copy, under the app's public path.
 *   The worker is then same-origin and nothing depends on unpkg at run time.
 */
const fs = require("fs");

const WORKER_FILE = "pdf.worker.min.js";

class PdfjsWorkerPlugin {
  apply(compiler) {
    compiler.hooks.emit.tap("PdfjsWorkerPlugin", (compilation) => {
      const source = fs.readFileSync(require.resolve("pdfjs-dist/legacy/build/pdf.worker.min.mjs"));
      compilation.assets[WORKER_FILE] = {
        source: () => source,
        size: () => source.length,
      };
    });
  }
}

// The line in react-doc-viewer's PDF plugin that sets the worker URL, in its esm and cjs builds
const UNPKG_WORKER_SRC =
  /"https:\/\/unpkg\.com\/pdfjs-dist@"\.concat\([\w.]+\.version, "\/legacy\/build\/pdf\.worker\.min\.js"\)/;

function reactDocViewerWorkerLoader(source) {
  if (!UNPKG_WORKER_SRC.test(source)) {
    // Fail the build rather than ship PDF previews that silently stop working
    throw new Error(
      "pdfjs-worker: react-doc-viewer no longer sets workerSrc as expected; update microplan/pdfjs-worker.js"
    );
  }
  return source.replace(UNPKG_WORKER_SRC, `__webpack_public_path__ + "${WORKER_FILE}"`);
}

module.exports = reactDocViewerWorkerLoader;
module.exports.PdfjsWorkerPlugin = PdfjsWorkerPlugin;
