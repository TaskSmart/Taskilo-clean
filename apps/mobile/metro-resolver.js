function resolveTypeScriptSource(context, moduleName, platform, resolveRequest) {
  const importer = context.originModulePath ?? "";
  // Router 58 removed the singleton store. The optional tracing adapter accepts an absent store.
  if (
    moduleName === "expo-router/build/global-state/router-store" &&
    /[\\/]expoRouterStore\.js$/.test(importer)
  ) {
    try {
      require.resolve(moduleName);
    } catch (error) {
      if (error.code === "MODULE_NOT_FOUND") return { type: "empty" };
      throw error;
    }
  }
  const isTypeScriptImporter = /\.[cm]?tsx?$/.test(importer);

  if (isTypeScriptImporter && moduleName.startsWith(".") && moduleName.endsWith(".js")) {
    try {
      return resolveRequest(context, moduleName.slice(0, -3), platform);
    } catch {
      // Preserve Metro's normal resolution and error for real JavaScript imports.
    }
  }

  return resolveRequest(context, moduleName, platform);
}

module.exports = { resolveTypeScriptSource };
