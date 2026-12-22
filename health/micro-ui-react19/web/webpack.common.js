const path = require("path");
const webpack = require("webpack");
const HtmlWebpackPlugin = require("html-webpack-plugin");
const dotenv = require("dotenv");

// Note on the Lighthouse "robots.txt is not valid" failure: this build cannot fix it,
// so please do not add a plugin here that copies public/robots.txt into the output.
// Everything this build emits is published under the publicPath (/${BUILD_VARIANT}/),
// and docker/nginx.conf.template only defines a location for that prefix. Lighthouse
// and crawlers read /robots.txt at the origin root, which never reaches this
// container at all - the ingress answers it with a 503, and the response is missing
// the X-Frame-Options and X-Content-Type-Options headers our nginx adds to every
// response it serves, which is how you can tell. It has to be fixed in the ingress.
//
// Load package.json to get the homepage/publicPath
const packageJson = require("./package.json");
const publicPath = packageJson.homepage || "/";

// Load .env variables
const envFile = dotenv.config().parsed || {};

// Make DefinePlugin-compatible keys
const envKeys = Object.entries(envFile).reduce((acc, [key, val]) => {
  acc[`process.env.${key}`] = JSON.stringify(val);
  return acc;
}, {});

module.exports = {
  entry: path.resolve(__dirname, "src/index.js"),
  module: {
    rules: [
      {
        test: /\.(js|jsx)$/,
        exclude: /node_modules/,
        use: {
          loader: "babel-loader",
          options: {
            presets: ["@babel/preset-env", "@babel/preset-react"],
            plugins: ["@babel/plugin-proposal-optional-chaining"],
          },
        },
      },
      {
        test: /\.css$/i,
        use: ["style-loader", "css-loader"],
      },
      {
        test: /\.(png|svg|jpg|jpeg|gif)$/i,
        type: "asset/resource",
      },
      {
        test: /\.(woff|woff2|eot|ttf|otf)$/i,
        type: "asset/resource",
      },
    ],
  },
  plugins: [
    new HtmlWebpackPlugin({
      template: path.resolve(__dirname, "public/index.html"),
      publicPath: publicPath,
      templateParameters: {
        REACT_APP_GLOBAL: process.env.REACT_APP_GLOBAL || '',
      },
    }),
    new webpack.DefinePlugin({
      ...envKeys,
      "process.env.NODE_ENV": JSON.stringify(process.env.NODE_ENV || "development"),
    }),
    new webpack.ProvidePlugin({
      process: "process/browser",
      React: "react",
      ReactDOM: "react-dom",
    }),
  ],
  resolve: {
    extensions: [".js", ".jsx"],
    modules: [
      path.resolve(__dirname, "node_modules"),
      "node_modules"
    ],
    alias: {
      "ReactDOM": path.resolve(__dirname, "node_modules/react-dom"),
      "React": path.resolve(__dirname, "node_modules/react"),
      "react": path.resolve(__dirname, "node_modules/react"),
      "react-dom": path.resolve(__dirname, "node_modules/react-dom"),
      "react-dom/client": path.resolve(__dirname, "node_modules/react-dom/client.js"),
      "react/jsx-runtime": path.resolve(__dirname, "node_modules/react/jsx-runtime.js"),
      "react-query": require.resolve("@tanstack/react-query"),
      // Add aliases for local packages to ensure proper resolution
      "lodash": "lodash-es",
      "@egovernments/digit-ui-module-campaign-manager": path.resolve(__dirname, "packages/modules/campaign-manager/dist/main.js"),
      "@egovernments/digit-ui-module-health-pgr": path.resolve(__dirname, "packages/modules/pgr/dist/main.js"),
      "@egovernments/digit-ui-module-health-hrms": path.resolve(__dirname, "packages/modules/health-hrms/dist/main.js"),
      "@egovernments/digit-ui-module-health-payments": path.resolve(__dirname, "packages/modules/health-payments/dist/main.js"),
      "@egovernments/digit-ui-module-health-dedupe": path.resolve(__dirname, "packages/modules/health-dedupe/dist/main.js"),
      "@egovernments/digit-ui-module-health-dss": path.resolve(__dirname, "packages/modules/health-dss/dist/main.js"),
      "@egovernments/digit-ui-health-css": path.resolve(__dirname, "packages/css/dist/index.css"),
      // Dedup aliases: force all @egovernments packages to resolve from the top-level node_modules
      "@egovernments/digit-ui-libraries": path.resolve(__dirname, "node_modules/@egovernments/digit-ui-libraries"),
      "@egovernments/digit-ui-module-core": path.resolve(__dirname, "node_modules/@egovernments/digit-ui-module-core"),
      "@egovernments/digit-ui-module-workbench": path.resolve(__dirname, "node_modules/@egovernments/digit-ui-module-workbench"),
      "@egovernments/digit-ui-react-components": path.resolve(__dirname, "node_modules/@egovernments/digit-ui-react-components"),
      "@egovernments/digit-ui-svg-components": path.resolve(__dirname, "node_modules/@egovernments/digit-ui-svg-components"),
      "@egovernments/digit-ui-components": path.resolve(__dirname, "node_modules/@egovernments/digit-ui-components"),
    },
    fallback: {
      fs: false,
      path: false,
      crypto: false,
      stream: false,
      buffer: false,
      url: false,
    },
    // Ensure webpack doesn't cache these modules aggressively
    unsafeCache: false,
  },
  externals: {
    xlsx: "XLSX",
  },
  output: {
    path: path.resolve(__dirname, "build"),
    clean: true,
    publicPath: publicPath,
  },
};