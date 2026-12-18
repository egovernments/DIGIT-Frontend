const path = require("path");
const HtmlWebpackPlugin = require("html-webpack-plugin");
const { CleanWebpackPlugin } = require("clean-webpack-plugin");
// install-deps.sh copies this config into web/, so this path is relative to web/
const { PdfjsWorkerPlugin } = require("./microplan/pdfjs-worker");
// const BundleAnalyzerPlugin = require('webpack-bundle-analyzer').BundleAnalyzerPlugin;

module.exports = {
  // mode: 'development',
  entry: "./src/index.js",
  devtool: "none",
  module: {
    rules: [
      {
        test: /\.(js)$/,
        exclude: /node_modules/,
        use: ["babel-loader"],
      },
      {
        test: /\.mjs$/,
        include: /pdfjs-dist/,
        // Loaders run last to first: pdf.js's own webpack names are renamed first so they stop
        // clashing with webpack 4's, then babel transpiles. See microplan/pdfjs-webpack4-loader.js.
        use: [
          {
            loader: "babel-loader",
            options: {
              configFile: false,
              babelrc: false,
              presets: [
                ["@babel/preset-env", {
                  targets: { chrome: "67" },
                  shippedProposals: true,
                  modules: false,
                }],
              ],
            },
          },
          // install-deps.sh copies this config into web/, so at build time __dirname is web/
          path.resolve(__dirname, "microplan", "pdfjs-webpack4-loader.js"),
        ],
      },
      {
        // Point react-doc-viewer's PDF previews at the worker copied in by PdfjsWorkerPlugin.
        // See microplan/pdfjs-worker.js.
        test: /@cyntler[\\/]react-doc-viewer[\\/]dist[\\/](esm|cjs)[\\/]plugins[\\/]pdf[\\/]index\.js$/,
        use: [path.resolve(__dirname, "microplan", "pdfjs-worker.js")],
      },
      {
        test: /\.css$/i,
        use: ["style-loader", "css-loader"],
      },
      {
        test: /\.(png|jpe?g|gif)$/i,
        use: [
          {
            loader: 'file-loader',
          },
        ],
      },
    ],
  },
  output: {
    filename: "[name].bundle.js",
    path: path.resolve(__dirname, "build"),
    publicPath: "/microplan-ui/",
  },
  optimization: {
    splitChunks: {
      chunks: 'all',
      minSize:20000,
      maxSize:50000,
      enforceSizeThreshold:50000,
      minChunks:1,
      maxAsyncRequests:30,
      maxInitialRequests:30
    },
  },
  plugins: [
    new CleanWebpackPlugin(),
    // new BundleAnalyzerPlugin(),
    new HtmlWebpackPlugin({ inject: true, template: "public/index.html" }),
    new PdfjsWorkerPlugin(),
  ],
};