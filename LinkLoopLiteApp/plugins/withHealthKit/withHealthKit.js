/**
 * Expo Config Plugin: withHealthKit
 *
 * Adds HealthKit capability and entitlement to the main iOS app target.
 * - Adds HealthKit entitlement (read/write)
 * - Adds NSHealthShareUsageDescription + NSHealthUpdateUsageDescription to Info.plist
 * - Adds HealthKit capability to the Xcode project
 */
const {
  withEntitlementsPlist,
  withInfoPlist,
  withXcodeProject,
} = require("expo/config-plugins");

/**
 * Add HealthKit entitlements.
 */
const withHealthKitEntitlements = (config) => {
  return withEntitlementsPlist(config, (config) => {
    config.modResults["com.apple.developer.healthkit"] = true;
    // Clinical Health Records removed 2026-10-22 (App Store Guideline 2.5.1
    // rejection on 2.0.2 build 216): LinkLoop only reads/writes blood
    // glucose, so the health-records entitlement must never be set here.
    delete config.modResults["com.apple.developer.healthkit.access"];
    return config;
  });
};

/**
 * Add HealthKit usage description strings to Info.plist.
 */
const withHealthKitInfoPlist = (config) => {
  return withInfoPlist(config, (config) => {
    config.modResults.NSHealthShareUsageDescription =
      "LinkLoop reads your glucose data from Apple Health to display readings, trends, and insights — keeping everything in one place.";
    config.modResults.NSHealthUpdateUsageDescription =
      "LinkLoop saves glucose readings you log to Apple Health so all your health data stays synced.";
    return config;
  });
};

/**
 * Add HealthKit capability to the Xcode project's main target.
 */
const withHealthKitCapability = (config) => {
  return withXcodeProject(config, (config) => {
    const project = config.modResults;
    const targetUuid = project.getFirstTarget().uuid;

    // Add HealthKit to system capabilities
    if (project.addTargetAttribute) {
      project.addTargetAttribute("SystemCapabilities", {
        "com.apple.HealthKit": { enabled: 1 },
      }, targetUuid);
    }

    // Add HealthKit.framework
    const frameworksGroup = project.pbxFrameworksBuildPhaseObj(targetUuid);
    if (frameworksGroup) {
      project.addFramework("HealthKit.framework", {
        target: targetUuid,
        link: true,
        weak: false,
      });
    }

    return config;
  });
};

/**
 * Main plugin — chains all HealthKit modifications.
 */
const withHealthKit = (config) => {
  config = withHealthKitEntitlements(config);
  config = withHealthKitInfoPlist(config);
  config = withHealthKitCapability(config);
  return config;
};

module.exports = withHealthKit;
