// Resolve Expo's preset inside isolated pnpm installations.
const preset = require.resolve("babel-preset-expo", {
  paths: [require.resolve("expo/package.json")],
});

// Hermes parses the entire shared bundle, including Node-only probes. Metro's
// ignore comments leave import() expressions that Hermes cannot compile.
// Limit this transform to the desktop adapters and fail any Node probe closed.
// The statically bundled mobile SDK and all message operations stay unchanged.
function nodeImportsOnHermes({ types: t }) {
  return {
    visitor: {
      CallExpression(path, state) {
        if (!t.isImport(path.node.callee)) return;
        const file = state.filename.replaceAll("\\", "/");
        if (!/\/packages\/crypto\/dist\/adapters\/(libsignal(-native)?|opene2ee-(pqxdh-probe|signal))\.js$/.test(file)) return;
        const [source] = path.node.arguments;
        if (t.isStringLiteral(source) && !["@signalapp/libsignal-client", "./libsignal-native.js"].includes(source.value)) return;
        path.replaceWith(t.callExpression(
          t.memberExpression(t.identifier("Promise"), t.identifier("reject")),
          [t.newExpression(t.identifier("Error"), [t.stringLiteral("Node modules unavailable on Hermes")])],
        ));
      },
    },
  };
}

module.exports = {
  presets: [[preset, { unstable_transformImportMeta: true }]],
  plugins: [nodeImportsOnHermes],
};
