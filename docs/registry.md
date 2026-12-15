# Module inventory

Open **Plugins** in the sidebar. The inventory appears above the package installer. Search by module name, identifier, status, source file or adapter. Expand a row to see the module's origin and what it can access.

- **Installed plugins** lists SKILL.md and Wasm packages saved in this browser profile. Remove a package with its button in the installer below. The installer records the SHA-256 digest but does not retain the original URL or a package release version. The inventory displays that recorded digest without running the package. An installed status alone does not verify integrity. Wasm validation checks the binary and allowed imports before execution.
- **Kernel modules** comes from the running WebAssembly kernel's resolved manifest. Each entry shows its API version, declared permissions and dependencies. These are required components.
- **Bundled features** groups related files shipped in the app. Expand a feature to inspect its source files, capabilities and supported adapters. The app does not assign independent release numbers to these files. A model revision identifies model assets only.

**Bundled** means the code ships with this build. **Available** indicates the corresponding browser capability is present. Neither status verifies provider credentials or grants permissions. The inventory reports host and native bridge detection, current model configuration, locally installed speech weights, and connected sessions when their state is available. It does not initiate connections, prompt for permissions, execute plugins, or display API keys, model prompts and package bodies.

For maintainers, update the file groups in `apps/web/registry.js` when introducing application modules. Run `node --test tests/registry.mjs` to check the resolved manifest, source coverage and package metadata. Set `CHROMIUM_PATH` to exercise the registry inside the app with an isolated browser profile.
