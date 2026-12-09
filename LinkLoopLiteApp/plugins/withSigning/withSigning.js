/**
 * withSigning — keeps App Store distribution signing applied across
 * `expo prebuild --clean`.
 *
 * `prebuild --clean` regenerates ios/ from scratch, which drops every
 * PROVISIONING_PROFILE_SPECIFIER / CODE_SIGN_STYLE / DEVELOPMENT_TEAM
 * override. The archive then falls back to automatic signing and fails with
 * "No Accounts: Add a new account in Accounts settings" for the watch and
 * widget targets (their capabilities are not on the dev team profile).
 *
 * This plugin re-applies the manual App Store profile mapping on every
 * Release build configuration, and forces aps-environment=production.
 *
 * The profile names below are the App Store profiles installed in
 * ~/Library/MobileDevice/Provisioning Profiles. Update them if the profiles
 * are regenerated (check with `security cms -D -i <profile>`).
 */
const { withXcodeProject, withEntitlementsPlist } = require("expo/config-plugins");

const TEAM_ID = "CT3KS56744";
const SIGNING_IDENTITY = "iPhone Distribution: VibeCMD LLC (CT3KS56744)";

const PROFILES = {
  "com.vibecmd.linkloop":
    "*[expo] com.vibecmd.linkloop AppStore 2026-03-28T04:22:19.389Z",
  "com.vibecmd.linkloop.widgets":
    "*[expo] com.vibecmd.linkloop.widgets AppStore 2026-04-11T22:31:45.116Z",
  "com.vibecmd.linkloop.watchkitapp":
    "*[expo] com.vibecmd.linkloop.watchkitapp AppStore 2026-03-08T21:47:46.426Z",
  "com.vibecmd.linkloop.watchkitapp.widgets":
    "*[expo] com.vibecmd.linkloop.watchkitapp.widgets AppStore 2026-03-08T21:48:00.555Z",
};

function applySigning(project) {
  const configurations = project.pbxXCBuildConfigurationSection();
  let patched = 0;

  for (const key of Object.keys(configurations)) {
    const config = configurations[key];
    const settings = config && config.buildSettings;
    if (!settings || config.name !== "Release") continue;

    const bundleId = settings.PRODUCT_BUNDLE_IDENTIFIER;
    if (!bundleId || !PROFILES[bundleId]) continue;

    // Values MUST be pre-quoted: the `xcode` library writes build settings
    // verbatim, so an unquoted value containing spaces, `*`, `[` or `(` will
    // produce an invalid pbxproj. This mirrors what @expo/config-plugins'
    // own ProvisioningProfile helper does.
    settings.CODE_SIGN_STYLE = "Manual";
    settings.DEVELOPMENT_TEAM = `"${TEAM_ID}"`;
    settings.CODE_SIGN_IDENTITY = `"${SIGNING_IDENTITY}"`;
    settings.PROVISIONING_PROFILE_SPECIFIER = `"${PROFILES[bundleId]}"`;
    patched += 1;
  }

  if (patched !== Object.keys(PROFILES).length) {
    console.warn(
      `[withSigning] expected ${Object.keys(PROFILES).length} Release targets, patched ${patched}`
    );
  }

  return project;
}

const withSigning = (config) => {
  // Push notifications need the production APNs environment for App Store
  // builds; prebuild defaults the entitlement to "development".
  config = withEntitlementsPlist(config, (cfg) => {
    cfg.modResults["aps-environment"] = "production";
    return cfg;
  });

  return withXcodeProject(config, (cfg) => {
    cfg.modResults = applySigning(cfg.modResults);
    return cfg;
  });
};

module.exports = withSigning;
module.exports.applySigning = applySigning;
