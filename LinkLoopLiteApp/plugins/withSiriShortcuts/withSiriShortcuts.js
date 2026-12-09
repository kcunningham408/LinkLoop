/**
 * Expo Config Plugin: withSiriShortcuts
 *
 * Adds Siri / App Intents capability to the main iOS app target.
 *   1. Copies LinkLoopShortcuts.swift into ios/<appName>/
 *   2. Adds it to the main target's Sources build phase
 *   3. Adds Siri entitlement
 *   4. Adds NSSiriUsageDescription to Info.plist
 */
const {
  withXcodeProject,
  withEntitlementsPlist,
  withInfoPlist,
} = require("expo/config-plugins");
const fs = require("fs");
const path = require("path");

const withSiriShortcuts = (config) => {
  // Step 1: Add Siri entitlement
  config = withEntitlementsPlist(config, (config) => {
    config.modResults["com.apple.developer.siri"] = true;
    return config;
  });

  // Step 1b: Add NSSiriUsageDescription to Info.plist
  config = withInfoPlist(config, (config) => {
    if (!config.modResults.NSSiriUsageDescription) {
      config.modResults.NSSiriUsageDescription =
        "LinkLoop uses Siri to let you check your glucose and log readings hands-free.";
    }
    return config;
  });

  // Step 2: Copy Shortcuts Swift file + add to Xcode target
  config = withXcodeProject(config, (config) => {
    const project = config.modResults;
    const appName = config.modRequest.projectName;
    const iosDir = config.modRequest.platformProjectRoot;
    const projectRoot = config.modRequest.projectRoot;

    // ── Copy source file ──
    const srcFile = path.join(projectRoot, "watch-source", "iPhone", "LinkLoopShortcuts.swift");
    const destFile = path.join(iosDir, appName, "LinkLoopShortcuts.swift");
    if (fs.existsSync(srcFile)) {
      fs.copyFileSync(srcFile, destFile);
    } else {
      console.warn("[withSiriShortcuts] LinkLoopShortcuts.swift not found — skipping");
      return config;
    }

    // ── Add to main target Sources phase ──
    const mainTargetUuid = project.getFirstTarget().uuid;

    // Find main app group
    let mainAppGroupKey = null;
    const groups = project.hash.project.objects["PBXGroup"];
    for (const key in groups) {
      if (key.endsWith("_comment")) continue;
      const grp = groups[key];
      if (grp && (grp.path === appName || grp.name === appName) && grp.isa === "PBXGroup") {
        mainAppGroupKey = key;
        break;
      }
    }

    const filePath = `${appName}/LinkLoopShortcuts.swift`;
    const pbxFile = require("xcode/lib/pbxFile");
    const file = new pbxFile(filePath);
    if (!project.hasFile(file.path)) {
      file.fileRef = project.generateUuid();
      file.uuid = project.generateUuid();
      file.target = mainTargetUuid;
      file.sourceTree = '"SOURCE_ROOT"';

      project.addToPbxFileReferenceSection(file);
      project.addToPbxBuildFileSection(file);

      // Find Sources build phase for main target
      const nativeTargets = project.pbxNativeTargetSection();
      const mainTarget = nativeTargets[mainTargetUuid];
      if (mainTarget && mainTarget.buildPhases) {
        const srcSection = project.hash.project.objects["PBXSourcesBuildPhase"];
        for (const bp of mainTarget.buildPhases) {
          if (srcSection && srcSection[bp.value]) {
            srcSection[bp.value].files.push({
              value: file.uuid,
              comment: "LinkLoopShortcuts.swift in Sources",
            });
            break;
          }
        }
      }

      if (mainAppGroupKey) {
        project.addToPbxGroup(file, mainAppGroupKey);
      }
    }

    // Add Siri system capability
    if (project.addTargetAttribute) {
      project.addTargetAttribute("SystemCapabilities", {
        "com.apple.Siri": { enabled: 1 },
      }, mainTargetUuid);
    }

    return config;
  });

  return config;
};

module.exports = withSiriShortcuts;
