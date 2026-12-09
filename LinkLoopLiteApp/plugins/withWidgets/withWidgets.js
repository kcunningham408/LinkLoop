/**
 * Expo Config Plugin: withWidgets
 *
 * Injects an iPhone WidgetKit extension (LinkLoopWidgets) into the Xcode
 * project. This is the HOME SCREEN + LOCK SCREEN widget (iOS, not watchOS).
 *
 * Steps:
 *   1. Add App Group entitlement to iPhone app (shared container for widgets)
 *   2. Copy widget Swift source from watch-source/LinkLoopWidgets/ into ios/
 *   3. Create LinkLoopWidgets native target with build phases/settings
 *   4. Embed the .appex in the main iPhone app
 *   5. Set up target dependency
 */
const {
  withXcodeProject,
  withEntitlementsPlist,
  withInfoPlist,
  withDangerousMod,
} = require("expo/config-plugins");
const fs = require("fs");
const path = require("path");

// ─── Helpers ───────────────────────────────────────────────────────────

function copyDirSync(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirSync(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function walkSync(dir, base = "") {
  let results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? `${base}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      results = results.concat(walkSync(path.join(dir, entry.name), rel));
    } else {
      results.push(rel);
    }
  }
  return results;
}

function patchPlistVersion(plistPath, version, buildNumber) {
  if (!fs.existsSync(plistPath)) return;
  let content = fs.readFileSync(plistPath, "utf8");
  content = content.replace(
    /<key>CFBundleShortVersionString<\/key>\s*<string>[^<]*<\/string>/,
    `<key>CFBundleShortVersionString</key>\n\t\t<string>${version}</string>`
  );
  content = content.replace(
    /<key>CFBundleVersion<\/key>\s*<string>[^<]*<\/string>/,
    `<key>CFBundleVersion</key>\n\t\t<string>${buildNumber}</string>`
  );
  fs.writeFileSync(plistPath, content);
}

// ─── Main Plugin ───────────────────────────────────────────────────────

const withWidgets = (config) => {
  const widgetBundleId = "com.vibecmd.linkloop.widgets";
  const appGroupId = "group.com.vibecmd.linkloop.shared";

  // Step 1: Add App Group entitlement to the main iPhone app
  config = withEntitlementsPlist(config, (config) => {
    const groups = config.modResults["com.apple.security.application-groups"] || [];
    if (!groups.includes(appGroupId)) {
      groups.push(appGroupId);
    }
    config.modResults["com.apple.security.application-groups"] = groups;
    return config;
  });

  // Step 1b: Add Live Activities support to Info.plist
  config = withInfoPlist(config, (config) => {
    config.modResults.NSSupportsLiveActivities = true;
    return config;
  });

  // Step 2: Copy widget source + inject Xcode target
  config = withXcodeProject(config, (config) => {
    const project = config.modResults;
    const appName = config.modRequest.projectName;
    const iosDir = config.modRequest.platformProjectRoot;
    const projectRoot = config.modRequest.projectRoot;
    const version = config.ios?.version || config.version || "1.0.0";
    const buildNumber = config.ios?.buildNumber || "1";

    const widgetSourceDir = path.join(projectRoot, "watch-source", "LinkLoopWidgets");
    const widgetDest = path.join(iosDir, "LinkLoopWidgets");

    // Skip if widget source doesn't exist
    if (!fs.existsSync(widgetSourceDir)) {
      console.warn("[withWidgets] watch-source/LinkLoopWidgets/ not found — skipping");
      return config;
    }

    // ── Copy source into ios/ ──
    copyDirSync(widgetSourceDir, widgetDest);

    // ── Copy iPhone-side WidgetBridge native module ──
    const bridgeSwift = path.join(projectRoot, "watch-source", "iPhone", "LinkLoopWidgetBridge.swift");
    const bridgeObjC = path.join(projectRoot, "watch-source", "iPhone", "LinkLoopWidgetBridge.m");
    if (fs.existsSync(bridgeSwift)) {
      fs.copyFileSync(bridgeSwift, path.join(iosDir, appName, "LinkLoopWidgetBridge.swift"));
    }
    if (fs.existsSync(bridgeObjC)) {
      fs.copyFileSync(bridgeObjC, path.join(iosDir, appName, "LinkLoopWidgetBridge.m"));
    }

    // ── Sync version numbers ──
    patchPlistVersion(path.join(widgetDest, "Info.plist"), version, buildNumber);

    // ── Ensure dependency sections exist ──
    if (!project.hash.project.objects["PBXTargetDependency"]) {
      project.hash.project.objects["PBXTargetDependency"] = {};
    }
    if (!project.hash.project.objects["PBXContainerItemProxy"]) {
      project.hash.project.objects["PBXContainerItemProxy"] = {};
    }

    // ════════════════════════════════════════════════════════════════════
    // Create LinkLoopWidgets native target (iPhone widget extension)
    // ════════════════════════════════════════════════════════════════════

    const targetUuid = project.generateUuid();
    const productUuid = project.generateUuid();
    const configListUuid = project.generateUuid();
    const debugConfigUuid = project.generateUuid();
    const releaseConfigUuid = project.generateUuid();

    // -- PBXFileReference for the .appex product --
    if (!project.hash.project.objects["PBXFileReference"]) {
      project.hash.project.objects["PBXFileReference"] = {};
    }
    project.hash.project.objects["PBXFileReference"][productUuid] = {
      isa: "PBXFileReference",
      explicitFileType: '"wrapper.app-extension"',
      includeInIndex: 0,
      name: '"LinkLoopWidgets.appex"',
      path: '"LinkLoopWidgets.appex"',
      sourceTree: "BUILT_PRODUCTS_DIR",
    };
    project.hash.project.objects["PBXFileReference"][`${productUuid}_comment`] =
      "LinkLoopWidgets.appex";

    // Add .appex to Products group
    const productsGroupUuid = Object.keys(project.hash.project.objects["PBXGroup"] || {}).find(
      (k) => {
        const g = project.hash.project.objects["PBXGroup"][k];
        return g && !k.endsWith("_comment") && g.name === '"Products"';
      }
    );
    if (productsGroupUuid) {
      const grp = project.hash.project.objects["PBXGroup"][productsGroupUuid];
      if (grp && grp.children) {
        grp.children.push({ value: productUuid, comment: "LinkLoopWidgets.appex" });
      }
    }

    // -- Build settings --
    const buildSettings = {
      SDKROOT: "iphoneos",
      TARGETED_DEVICE_FAMILY: '"1,2"',
      IPHONEOS_DEPLOYMENT_TARGET: "16.0",
      SWIFT_VERSION: "5.0",
      DEVELOPMENT_TEAM: "CT3KS56744",
      PRODUCT_BUNDLE_IDENTIFIER: `"${widgetBundleId}"`,
      INFOPLIST_FILE: '"LinkLoopWidgets/Info.plist"',
      CODE_SIGN_ENTITLEMENTS: '"LinkLoopWidgets/LinkLoopWidgets.entitlements"',
      PRODUCT_NAME: '"$(TARGET_NAME)"',
      MARKETING_VERSION: version,
      CURRENT_PROJECT_VERSION: buildNumber,
      GENERATE_INFOPLIST_FILE: "NO",
      SWIFT_EMIT_LOC_STRINGS: "YES",
      SKIP_INSTALL: "YES",
      SUPPORTS_MACCATALYST: "NO",
      LD_RUNPATH_SEARCH_PATHS:
        '"$(inherited) @executable_path/Frameworks @executable_path/../../Frameworks"',
      ASSETCATALOG_COMPILER_GLOBAL_ACCENT_COLOR_NAME: '"AccentColor"',
      ASSETCATALOG_COMPILER_WIDGET_BACKGROUND_COLOR_NAME: '"WidgetBackground"',
    };

    // -- Build configurations --
    if (!project.hash.project.objects["XCBuildConfiguration"]) {
      project.hash.project.objects["XCBuildConfiguration"] = {};
    }
    project.hash.project.objects["XCBuildConfiguration"][debugConfigUuid] = {
      isa: "XCBuildConfiguration",
      name: "Debug",
      buildSettings: { ...buildSettings, DEBUG_INFORMATION_FORMAT: '"dwarf-with-dsym"' },
    };
    project.hash.project.objects["XCBuildConfiguration"][`${debugConfigUuid}_comment`] = "Debug";

    project.hash.project.objects["XCBuildConfiguration"][releaseConfigUuid] = {
      isa: "XCBuildConfiguration",
      name: "Release",
      buildSettings: { ...buildSettings, DEBUG_INFORMATION_FORMAT: '"dwarf-with-dsym"' },
    };
    project.hash.project.objects["XCBuildConfiguration"][`${releaseConfigUuid}_comment`] = "Release";

    // -- Configuration list --
    if (!project.hash.project.objects["XCConfigurationList"]) {
      project.hash.project.objects["XCConfigurationList"] = {};
    }
    project.hash.project.objects["XCConfigurationList"][configListUuid] = {
      isa: "XCConfigurationList",
      buildConfigurations: [
        { value: debugConfigUuid, comment: "Debug" },
        { value: releaseConfigUuid, comment: "Release" },
      ],
      defaultConfigurationIsVisible: 0,
      defaultConfigurationName: "Release",
    };
    project.hash.project.objects["XCConfigurationList"][`${configListUuid}_comment`] =
      'Build configuration list for PBXNativeTarget "LinkLoopWidgets"';

    // -- Build phases --
    const sourcesUuid = project.generateUuid();
    const resourcesUuid = project.generateUuid();
    const frameworksUuid = project.generateUuid();

    if (!project.hash.project.objects["PBXSourcesBuildPhase"]) {
      project.hash.project.objects["PBXSourcesBuildPhase"] = {};
    }
    project.hash.project.objects["PBXSourcesBuildPhase"][sourcesUuid] = {
      isa: "PBXSourcesBuildPhase",
      buildActionMask: 2147483647,
      files: [],
      runOnlyForDeploymentPostprocessing: 0,
    };
    project.hash.project.objects["PBXSourcesBuildPhase"][`${sourcesUuid}_comment`] = "Sources";

    if (!project.hash.project.objects["PBXResourcesBuildPhase"]) {
      project.hash.project.objects["PBXResourcesBuildPhase"] = {};
    }
    project.hash.project.objects["PBXResourcesBuildPhase"][resourcesUuid] = {
      isa: "PBXResourcesBuildPhase",
      buildActionMask: 2147483647,
      files: [],
      runOnlyForDeploymentPostprocessing: 0,
    };
    project.hash.project.objects["PBXResourcesBuildPhase"][`${resourcesUuid}_comment`] = "Resources";

    if (!project.hash.project.objects["PBXFrameworksBuildPhase"]) {
      project.hash.project.objects["PBXFrameworksBuildPhase"] = {};
    }
    project.hash.project.objects["PBXFrameworksBuildPhase"][frameworksUuid] = {
      isa: "PBXFrameworksBuildPhase",
      buildActionMask: 2147483647,
      files: [],
      runOnlyForDeploymentPostprocessing: 0,
    };
    project.hash.project.objects["PBXFrameworksBuildPhase"][`${frameworksUuid}_comment`] = "Frameworks";

    // -- PBXNativeTarget --
    if (!project.hash.project.objects["PBXNativeTarget"]) {
      project.hash.project.objects["PBXNativeTarget"] = {};
    }
    project.hash.project.objects["PBXNativeTarget"][targetUuid] = {
      isa: "PBXNativeTarget",
      buildConfigurationList: configListUuid,
      buildPhases: [
        { value: sourcesUuid, comment: "Sources" },
        { value: resourcesUuid, comment: "Resources" },
        { value: frameworksUuid, comment: "Frameworks" },
      ],
      buildRules: [],
      dependencies: [],
      name: '"LinkLoopWidgets"',
      productName: '"LinkLoopWidgets"',
      productReference: productUuid,
      productType: '"com.apple.product-type.app-extension"',
    };
    project.hash.project.objects["PBXNativeTarget"][`${targetUuid}_comment`] =
      "LinkLoopWidgets";

    // Register in project's targets array
    const projectObj = project.getFirstProject().firstProject;
    if (projectObj.targets) {
      projectObj.targets.push({ value: targetUuid, comment: "LinkLoopWidgets" });
    }

    // -- PBXGroup + source files --
    const mainGroupId = project.getFirstProject().firstProject.mainGroup;
    const widgetGroup = project.addPbxGroup(
      [], "LinkLoopWidgets", "LinkLoopWidgets", '"<group>"'
    );
    project.addToPbxGroup(widgetGroup.uuid, mainGroupId);

    // Add Swift files to Sources build phase
    const pbxFile = require("xcode/lib/pbxFile");
    const fileList = walkSync(widgetDest);
    for (const relFile of fileList.filter((f) => f.endsWith(".swift"))) {
      const absFile = `LinkLoopWidgets/${relFile}`;
      const file = new pbxFile(absFile);
      if (!project.hasFile(file.path)) {
        file.fileRef = project.generateUuid();
        file.uuid = project.generateUuid();
        file.target = targetUuid;
        file.sourceTree = '"SOURCE_ROOT"';
        project.addToPbxFileReferenceSection(file);
        project.addToPbxBuildFileSection(file);
        const sources =
          project.hash.project.objects["PBXSourcesBuildPhase"][sourcesUuid];
        if (sources && sources.files) {
          sources.files.push({
            value: file.uuid,
            comment: `${path.basename(absFile)} in Sources`,
          });
        }
        project.addToPbxGroup(file, widgetGroup.uuid);
      }
    }

    // ════════════════════════════════════════════════════════════════════
    // EMBED: "Embed Foundation Extensions" phase on main iPhone target
    // dstSubfolderSpec = 13 (PlugIns folder)
    // ════════════════════════════════════════════════════════════════════

    const mainTargetUuid = project.getFirstTarget().uuid;

    // Build file for embedding
    const embedFileUuid = project.generateUuid();
    if (!project.hash.project.objects["PBXBuildFile"]) {
      project.hash.project.objects["PBXBuildFile"] = {};
    }
    project.hash.project.objects["PBXBuildFile"][embedFileUuid] = {
      isa: "PBXBuildFile",
      fileRef: productUuid,
      settings: { ATTRIBUTES: ["RemoveHeadersOnCopy"] },
    };
    project.hash.project.objects["PBXBuildFile"][`${embedFileUuid}_comment`] =
      "LinkLoopWidgets.appex in Embed Foundation Extensions";

    // CopyFiles build phase
    const embedPhaseUuid = project.generateUuid();
    if (!project.hash.project.objects["PBXCopyFilesBuildPhase"]) {
      project.hash.project.objects["PBXCopyFilesBuildPhase"] = {};
    }
    project.hash.project.objects["PBXCopyFilesBuildPhase"][embedPhaseUuid] = {
      isa: "PBXCopyFilesBuildPhase",
      buildActionMask: 2147483647,
      dstPath: '""',
      dstSubfolderSpec: 13,
      files: [
        {
          value: embedFileUuid,
          comment: "LinkLoopWidgets.appex in Embed Foundation Extensions",
        },
      ],
      name: '"Embed Foundation Extensions"',
      runOnlyForDeploymentPostprocessing: 0,
    };
    project.hash.project.objects["PBXCopyFilesBuildPhase"][`${embedPhaseUuid}_comment`] =
      "Embed Foundation Extensions";

    // Add embed phase to main target
    const mainTarget = project.pbxNativeTargetSection()[mainTargetUuid];
    if (mainTarget && mainTarget.buildPhases) {
      mainTarget.buildPhases.push({
        value: embedPhaseUuid,
        comment: "Embed Foundation Extensions",
      });
    }

    // ════════════════════════════════════════════════════════════════════
    // DEPENDENCY: Main app depends on widget extension
    // ════════════════════════════════════════════════════════════════════

    const proxyUuid = project.generateUuid();
    const depUuid = project.generateUuid();

    project.hash.project.objects["PBXContainerItemProxy"][proxyUuid] = {
      isa: "PBXContainerItemProxy",
      containerPortal: project.getFirstProject().uuid,
      proxyType: 1,
      remoteGlobalIDString: targetUuid,
      remoteInfo: '"LinkLoopWidgets"',
    };
    project.hash.project.objects["PBXContainerItemProxy"][`${proxyUuid}_comment`] =
      "PBXContainerItemProxy";

    project.hash.project.objects["PBXTargetDependency"][depUuid] = {
      isa: "PBXTargetDependency",
      target: targetUuid,
      targetProxy: proxyUuid,
    };
    project.hash.project.objects["PBXTargetDependency"][`${depUuid}_comment`] =
      "PBXTargetDependency";

    if (mainTarget && mainTarget.dependencies) {
      mainTarget.dependencies.push({ value: depUuid, comment: "PBXTargetDependency" });
    }

    // ════════════════════════════════════════════════════════════════════
    // Add WidgetBridge native module files to main iPhone target
    // ════════════════════════════════════════════════════════════════════

    // Find main app's PBXGroup (e.g. "LinkLoop")
    let mainAppGroupKey = null;
    const groups = project.hash.project.objects["PBXGroup"];
    for (const key in groups) {
      if (key.endsWith("_comment")) continue;
      const grp = groups[key];
      if (grp && grp.path === appName && grp.isa === "PBXGroup") {
        mainAppGroupKey = key;
        break;
      }
    }
    if (!mainAppGroupKey) {
      for (const key in groups) {
        if (key.endsWith("_comment")) continue;
        const grp = groups[key];
        if (grp && grp.name === appName && grp.isa === "PBXGroup") {
          mainAppGroupKey = key;
          break;
        }
      }
    }

    // Helper: add a source file to a specific target's Sources phase
    function addSourceToMainTarget(filePath) {
      const pbxFileLib = require("xcode/lib/pbxFile");
      const file = new pbxFileLib(filePath);
      if (project.hasFile(file.path)) return;

      file.fileRef = project.generateUuid();
      file.uuid = project.generateUuid();
      file.target = mainTargetUuid;
      file.sourceTree = '"SOURCE_ROOT"';

      project.addToPbxFileReferenceSection(file);
      project.addToPbxBuildFileSection(file);

      // Find main target's Sources phase
      const mainTargetObj = project.pbxNativeTargetSection()[mainTargetUuid];
      if (mainTargetObj && mainTargetObj.buildPhases) {
        const srcSection = project.hash.project.objects["PBXSourcesBuildPhase"];
        for (const bp of mainTargetObj.buildPhases) {
          if (srcSection && srcSection[bp.value]) {
            srcSection[bp.value].files.push({
              value: file.uuid,
              comment: `${path.basename(filePath)} in Sources`,
            });
            break;
          }
        }
      }

      if (mainAppGroupKey) {
        project.addToPbxGroup(file, mainAppGroupKey);
      }
    }

    addSourceToMainTarget(`${appName}/LinkLoopWidgetBridge.swift`);
    addSourceToMainTarget(`${appName}/LinkLoopWidgetBridge.m`);

    return config;
  });

  // Step 3: Patch bridging header so Swift can find RCT types
  config = withDangerousMod(config, [
    "ios",
    (config) => {
      const iosDir = config.modRequest.platformProjectRoot;
      const appName = config.modRequest.projectName;
      const bridgingHeader = path.join(iosDir, appName, `${appName}-Bridging-Header.h`);

      if (fs.existsSync(bridgingHeader)) {
        let content = fs.readFileSync(bridgingHeader, "utf8");
        if (!content.includes("RCTBridgeModule")) {
          content += "\n#import <React/RCTBridgeModule.h>\n";
          fs.writeFileSync(bridgingHeader, content);
        }
      }
      return config;
    },
  ]);

  return config;
};

module.exports = withWidgets;
