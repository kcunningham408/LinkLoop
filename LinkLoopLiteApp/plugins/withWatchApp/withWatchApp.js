/**
 * Expo Config Plugin: withWatchApp
 *
 * Injects the LinkLoopWatch watchOS app + LinkLoopWatchWidgets WidgetKit extension
 * into the Xcode project during `expo prebuild`. Also adds iPhone-side
 * WatchSessionManager.swift and AppDelegate modifications.
 *
 * Source files live permanently in watch-source/ and are copied into ios/ on each prebuild.
 * Version numbers are synced automatically from app.json.
 *
 * Architecture (matches StrideLoop):
 *   3 targets: LinkLoop (iOS) → LinkLoopWatch (watchOS) → LinkLoopWatchWidgets (.appex)
 *   The .appex is embedded in the watch app's PlugIns/ via a PBXCopyFilesBuildPhase
 *   with dstSubfolderSpec = 13.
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

/**
 * Find the UUID of a specific build phase type for a target.
 */
function findBuildPhaseUuid(project, targetUuid, phaseType) {
  const nativeTargets = project.pbxNativeTargetSection();
  const target = nativeTargets[targetUuid];
  if (!target || !target.buildPhases) return null;

  const phaseSection = project.hash.project.objects[phaseType];
  if (!phaseSection) return null;

  for (const bp of target.buildPhases) {
    if (phaseSection[bp.value]) return bp.value;
  }
  return null;
}

/**
 * Add a source file to a specific target's Sources build phase only.
 */
function addSourceFileToTarget(project, filePath, groupKey, targetUuid) {
  const pbxFile = require("xcode/lib/pbxFile");
  const file = new pbxFile(filePath);
  if (project.hasFile(file.path)) return null;

  file.fileRef = project.generateUuid();
  file.uuid = project.generateUuid();
  file.target = targetUuid;
  file.sourceTree = '"SOURCE_ROOT"';

  project.addToPbxFileReferenceSection(file);
  project.addToPbxBuildFileSection(file);

  const sourcesPhaseUuid = findBuildPhaseUuid(project, targetUuid, "PBXSourcesBuildPhase");
  if (sourcesPhaseUuid) {
    const phase = project.hash.project.objects["PBXSourcesBuildPhase"][sourcesPhaseUuid];
    if (phase && phase.files) {
      phase.files.push({ value: file.uuid, comment: `${path.basename(filePath)} in Sources` });
    }
  }

  if (groupKey) {
    project.addToPbxGroup(file, groupKey);
  }
  return file;
}

/**
 * Add a resource file to a specific target's Resources build phase only.
 */
function addResourceFileToTarget(project, filePath, groupKey, targetUuid) {
  const pbxFile = require("xcode/lib/pbxFile");
  const file = new pbxFile(filePath);
  if (project.hasFile(file.path)) return null;

  file.fileRef = project.generateUuid();
  file.uuid = project.generateUuid();
  file.target = targetUuid;
  file.sourceTree = '"SOURCE_ROOT"';

  if (filePath.endsWith(".xcassets")) {
    file.lastKnownFileType = "folder.assetcatalog";
  }

  project.addToPbxFileReferenceSection(file);
  project.addToPbxBuildFileSection(file);

  const resourcesPhaseUuid = findBuildPhaseUuid(project, targetUuid, "PBXResourcesBuildPhase");
  if (resourcesPhaseUuid) {
    const phase = project.hash.project.objects["PBXResourcesBuildPhase"][resourcesPhaseUuid];
    if (phase && phase.files) {
      phase.files.push({ value: file.uuid, comment: `${path.basename(filePath)} in Resources` });
    }
  }

  if (groupKey) {
    project.addToPbxGroup(file, groupKey);
  }
  return file;
}

/**
 * Ensure Sources, Resources, and Frameworks build phases exist on a target.
 * addTarget for watch2_app/app_extension doesn't always create these.
 */
function ensureBuildPhases(project, targetUuid) {
  const nativeTargets = project.pbxNativeTargetSection();
  const target = nativeTargets[targetUuid];
  if (!target) return;
  if (!target.buildPhases) target.buildPhases = [];

  const hasPhase = (type) => {
    const section = project.hash.project.objects[type] || {};
    return target.buildPhases.some(bp => section[bp.value]);
  };

  const phases = [
    { type: "PBXSourcesBuildPhase", name: "Sources", front: true },
    { type: "PBXResourcesBuildPhase", name: "Resources", front: false },
    { type: "PBXFrameworksBuildPhase", name: "Frameworks", front: false },
  ];

  for (const p of phases) {
    if (!hasPhase(p.type)) {
      const uuid = project.generateUuid();
      if (!project.hash.project.objects[p.type]) {
        project.hash.project.objects[p.type] = {};
      }
      project.hash.project.objects[p.type][uuid] = {
        isa: p.type,
        buildActionMask: 2147483647,
        files: [],
        runOnlyForDeploymentPostprocessing: 0,
      };
      project.hash.project.objects[p.type][`${uuid}_comment`] = p.name;
      if (p.front) {
        target.buildPhases.unshift({ value: uuid, comment: p.name });
      } else {
        target.buildPhases.push({ value: uuid, comment: p.name });
      }
    }
  }
}

/**
 * Apply build settings to all configurations of a target.
 */
function setBuildSettings(project, targetUuid, settings) {
  const nativeTargets = project.pbxNativeTargetSection();
  const target = nativeTargets[targetUuid];
  if (!target?.buildConfigurationList) return;

  const configList = project.pbxXCConfigurationList()[target.buildConfigurationList];
  if (!configList?.buildConfigurations) return;

  for (const configRef of configList.buildConfigurations) {
    const bc = project.pbxXCBuildConfigurationSection()[configRef.value];
    if (!bc?.buildSettings) continue;
    Object.assign(bc.buildSettings, settings);
  }
}

// ─── Main plugin ───────────────────────────────────────────────────────

const withWatchApp = (config) => {
  // Step 1: iPhone entitlements
  config = withEntitlementsPlist(config, (config) => {
    if (!config.modResults["aps-environment"]) {
      config.modResults["aps-environment"] = "development";
    }
    return config;
  });

  // Step 2: Add BGTask identifier + background modes to Info.plist
  config = withInfoPlist(config, (config) => {
    const bgModes = config.modResults.UIBackgroundModes || [];
    if (!bgModes.includes("fetch")) bgModes.push("fetch");
    if (!bgModes.includes("processing")) bgModes.push("processing");
    if (!bgModes.includes("remote-notification"))
      bgModes.push("remote-notification");
    config.modResults.UIBackgroundModes = bgModes;

    const bgTaskIds =
      config.modResults.BGTaskSchedulerPermittedIdentifiers || [];
    if (!bgTaskIds.includes("com.vibecmd.linkloop.glucoseRefresh")) {
      bgTaskIds.push("com.vibecmd.linkloop.glucoseRefresh");
    }
    config.modResults.BGTaskSchedulerPermittedIdentifiers = bgTaskIds;
    return config;
  });

  // Step 3: Copy Watch + Widget source files and modify Xcode project
  config = withXcodeProject(config, (config) => {
    const project = config.modResults;
    const appName = config.modRequest.projectName;
    const iosDir = config.modRequest.platformProjectRoot;
    const projectRoot = config.modRequest.projectRoot;
    const watchSourceDir = path.join(projectRoot, "watch-source");
    const version = config.ios?.version || config.version || "1.0.0";
    const buildNumber = config.ios?.buildNumber || "1";

    const watchBundleId = "com.vibecmd.linkloop.watchkitapp";
    const widgetBundleId = "com.vibecmd.linkloop.watchkitapp.widgets";

    // ── Copy watch app source into ios/ ──
    const watchDest = path.join(iosDir, "LinkLoopWatch");
    copyDirSync(path.join(watchSourceDir, "LinkLoopWatch"), watchDest);

    // ── Copy widget extension source into ios/ ──
    const widgetDest = path.join(iosDir, "LinkLoopWatchWidgets");
    copyDirSync(path.join(watchSourceDir, "LinkLoopWatchWidgets"), widgetDest);

    // Copy iPhone-side WatchSessionManager
    const iphoneSrc = path.join(watchSourceDir, "iPhone", "WatchSessionManager.swift");
    const iphoneDest = path.join(iosDir, appName, "WatchSessionManager.swift");
    if (fs.existsSync(iphoneSrc)) {
      fs.copyFileSync(iphoneSrc, iphoneDest);
    }

    // ── Sync version numbers ──
    patchPlistVersion(path.join(watchDest, "Info.plist"), version, buildNumber);
    patchPlistVersion(path.join(widgetDest, "Info.plist"), version, buildNumber);

    // ── Ensure dependency sections exist before addTarget ──
    if (!project.hash.project.objects["PBXTargetDependency"]) {
      project.hash.project.objects["PBXTargetDependency"] = {};
    }
    if (!project.hash.project.objects["PBXContainerItemProxy"]) {
      project.hash.project.objects["PBXContainerItemProxy"] = {};
    }

    // ════════════════════════════════════════════════════════════════════
    // TARGET 1: LinkLoopWatch (watchOS app)
    // addTarget("watch2_app") auto-creates: Embed Watch Content phase on
    // main target + dependency main->watch
    // ════════════════════════════════════════════════════════════════════
    const watchTarget = project.addTarget(
      "LinkLoopWatch", "watch2_app", "LinkLoopWatch", watchBundleId
    );

    // Override product type: watch2_app creates watchapp2, we need standalone app
    const watchNativeSection = project.pbxNativeTargetSection();
    if (watchNativeSection[watchTarget.uuid]) {
      watchNativeSection[watchTarget.uuid].productType = '"com.apple.product-type.application"';
    }

    ensureBuildPhases(project, watchTarget.uuid);

    setBuildSettings(project, watchTarget.uuid, {
      SDKROOT: "watchos",
      TARGETED_DEVICE_FAMILY: "4",
      WATCHOS_DEPLOYMENT_TARGET: "10.0",
      SWIFT_VERSION: "5.0",
      DEVELOPMENT_TEAM: "CT3KS56744",
      PRODUCT_BUNDLE_IDENTIFIER: `"${watchBundleId}"`,
      INFOPLIST_FILE: '"LinkLoopWatch/Info.plist"',
      CODE_SIGN_ENTITLEMENTS: '"LinkLoopWatch/LinkLoopWatch.entitlements"',
      ASSETCATALOG_COMPILER_APPICON_NAME: "AppIcon",
      PRODUCT_NAME: '"$(TARGET_NAME)"',
      MARKETING_VERSION: version,
      CURRENT_PROJECT_VERSION: buildNumber,
      GENERATE_INFOPLIST_FILE: "NO",
      SWIFT_EMIT_LOC_STRINGS: "YES",
      ENABLE_PREVIEWS: "YES",
      LD_RUNPATH_SEARCH_PATHS: '"$(inherited) @executable_path/Frameworks"',
      SKIP_INSTALL: "YES",
      SUPPORTS_MACCATALYST: "NO",
      ALWAYS_EMBED_SWIFT_STANDARD_LIBRARIES: "YES",
    });

    // ── Watch PBXGroup + source files ──
    const watchGroup = project.addPbxGroup([], "LinkLoopWatch", "LinkLoopWatch", '"<group>"');
    const mainGroupId = project.getFirstProject().firstProject.mainGroup;
    project.addToPbxGroup(watchGroup.uuid, mainGroupId);

    const watchFileList = walkSync(watchDest);
    for (const relFile of watchFileList.filter(f => f.endsWith(".swift"))) {
      addSourceFileToTarget(project, `LinkLoopWatch/${relFile}`, watchGroup.uuid, watchTarget.uuid);
    }
    addResourceFileToTarget(project, "LinkLoopWatch/Assets.xcassets", watchGroup.uuid, watchTarget.uuid);
    addResourceFileToTarget(project, "LinkLoopWatch/PrivacyInfo.xcprivacy", watchGroup.uuid, watchTarget.uuid);

    // ════════════════════════════════════════════════════════════════════
    // TARGET 2: LinkLoopWatchWidgets (watchOS widget extension)
    // This is a SEPARATE .appex that gets embedded in the watch app's
    // PlugIns/ folder. It contains the @main WidgetBundle for complications.
    // ════════════════════════════════════════════════════════════════════

    // --- Create the widget extension native target manually ---
    // We do NOT use project.addTarget("app_extension") because it tries to
    // embed the extension in the MAIN (iPhone) target, not the watch target.
    // Instead we create all the pbxproj objects explicitly.

    const widgetTargetUuid = project.generateUuid();
    const widgetProductUuid = project.generateUuid();
    const widgetConfigListUuid = project.generateUuid();
    const widgetDebugConfigUuid = project.generateUuid();
    const widgetReleaseConfigUuid = project.generateUuid();

    // -- PBXFileReference for the .appex product --
    if (!project.hash.project.objects["PBXFileReference"]) {
      project.hash.project.objects["PBXFileReference"] = {};
    }
    project.hash.project.objects["PBXFileReference"][widgetProductUuid] = {
      isa: "PBXFileReference",
      explicitFileType: '"wrapper.app-extension"',
      includeInIndex: 0,
      name: '"LinkLoopWatchWidgets.appex"',
      path: '"LinkLoopWatchWidgets.appex"',
      sourceTree: "BUILT_PRODUCTS_DIR",
    };
    project.hash.project.objects["PBXFileReference"][`${widgetProductUuid}_comment`] =
      "LinkLoopWatchWidgets.appex";

    // Add .appex to Products group
    const productsGroupUuid = project.pbxGroupByName("Products")
      ? Object.keys(project.hash.project.objects["PBXGroup"]).find(k => {
          const g = project.hash.project.objects["PBXGroup"][k];
          return g && !k.endsWith("_comment") && g.name === '"Products"';
        })
      : null;
    if (productsGroupUuid) {
      const productsGroup = project.hash.project.objects["PBXGroup"][productsGroupUuid];
      if (productsGroup && productsGroup.children) {
        productsGroup.children.push({
          value: widgetProductUuid,
          comment: "LinkLoopWatchWidgets.appex",
        });
      }
    }

    // -- Build configurations for widget target --
    const widgetBuildSettings = {
      SDKROOT: "watchos",
      TARGETED_DEVICE_FAMILY: "4",
      WATCHOS_DEPLOYMENT_TARGET: "10.0",
      SWIFT_VERSION: "5.0",
      DEVELOPMENT_TEAM: "CT3KS56744",
      PRODUCT_BUNDLE_IDENTIFIER: `"${widgetBundleId}"`,
      INFOPLIST_FILE: '"LinkLoopWatchWidgets/Info.plist"',
      CODE_SIGN_ENTITLEMENTS: '"LinkLoopWatchWidgets/LinkLoopWatchWidgets.entitlements"',
      PRODUCT_NAME: '"$(TARGET_NAME)"',
      MARKETING_VERSION: version,
      CURRENT_PROJECT_VERSION: buildNumber,
      GENERATE_INFOPLIST_FILE: "NO",
      SWIFT_EMIT_LOC_STRINGS: "YES",
      SKIP_INSTALL: "YES",
      SUPPORTS_MACCATALYST: "NO",
      LD_RUNPATH_SEARCH_PATHS: '"$(inherited) @executable_path/Frameworks @executable_path/../../Frameworks"',
    };

    if (!project.hash.project.objects["XCBuildConfiguration"]) {
      project.hash.project.objects["XCBuildConfiguration"] = {};
    }
    project.hash.project.objects["XCBuildConfiguration"][widgetDebugConfigUuid] = {
      isa: "XCBuildConfiguration",
      name: "Debug",
      buildSettings: { ...widgetBuildSettings, DEBUG_INFORMATION_FORMAT: '"dwarf-with-dsym"' },
    };
    project.hash.project.objects["XCBuildConfiguration"][`${widgetDebugConfigUuid}_comment`] = "Debug";

    project.hash.project.objects["XCBuildConfiguration"][widgetReleaseConfigUuid] = {
      isa: "XCBuildConfiguration",
      name: "Release",
      buildSettings: { ...widgetBuildSettings, DEBUG_INFORMATION_FORMAT: '"dwarf-with-dsym"' },
    };
    project.hash.project.objects["XCBuildConfiguration"][`${widgetReleaseConfigUuid}_comment`] = "Release";

    if (!project.hash.project.objects["XCConfigurationList"]) {
      project.hash.project.objects["XCConfigurationList"] = {};
    }
    project.hash.project.objects["XCConfigurationList"][widgetConfigListUuid] = {
      isa: "XCConfigurationList",
      buildConfigurations: [
        { value: widgetDebugConfigUuid, comment: "Debug" },
        { value: widgetReleaseConfigUuid, comment: "Release" },
      ],
      defaultConfigurationIsVisible: 0,
      defaultConfigurationName: "Release",
    };
    project.hash.project.objects["XCConfigurationList"][`${widgetConfigListUuid}_comment`] =
      'Build configuration list for PBXNativeTarget "LinkLoopWatchWidgets"';

    // -- Sources, Resources, Frameworks phases for widget --
    const widgetSourcesUuid = project.generateUuid();
    const widgetResourcesUuid = project.generateUuid();
    const widgetFrameworksUuid = project.generateUuid();

    project.hash.project.objects["PBXSourcesBuildPhase"][widgetSourcesUuid] = {
      isa: "PBXSourcesBuildPhase",
      buildActionMask: 2147483647,
      files: [],
      runOnlyForDeploymentPostprocessing: 0,
    };
    project.hash.project.objects["PBXSourcesBuildPhase"][`${widgetSourcesUuid}_comment`] = "Sources";

    if (!project.hash.project.objects["PBXResourcesBuildPhase"]) {
      project.hash.project.objects["PBXResourcesBuildPhase"] = {};
    }
    project.hash.project.objects["PBXResourcesBuildPhase"][widgetResourcesUuid] = {
      isa: "PBXResourcesBuildPhase",
      buildActionMask: 2147483647,
      files: [],
      runOnlyForDeploymentPostprocessing: 0,
    };
    project.hash.project.objects["PBXResourcesBuildPhase"][`${widgetResourcesUuid}_comment`] = "Resources";

    if (!project.hash.project.objects["PBXFrameworksBuildPhase"]) {
      project.hash.project.objects["PBXFrameworksBuildPhase"] = {};
    }
    project.hash.project.objects["PBXFrameworksBuildPhase"][widgetFrameworksUuid] = {
      isa: "PBXFrameworksBuildPhase",
      buildActionMask: 2147483647,
      files: [],
      runOnlyForDeploymentPostprocessing: 0,
    };
    project.hash.project.objects["PBXFrameworksBuildPhase"][`${widgetFrameworksUuid}_comment`] = "Frameworks";

    // -- PBXNativeTarget for widget extension --
    if (!project.hash.project.objects["PBXNativeTarget"]) {
      project.hash.project.objects["PBXNativeTarget"] = {};
    }
    project.hash.project.objects["PBXNativeTarget"][widgetTargetUuid] = {
      isa: "PBXNativeTarget",
      buildConfigurationList: widgetConfigListUuid,
      buildPhases: [
        { value: widgetSourcesUuid, comment: "Sources" },
        { value: widgetResourcesUuid, comment: "Resources" },
        { value: widgetFrameworksUuid, comment: "Frameworks" },
      ],
      buildRules: [],
      dependencies: [],
      name: '"LinkLoopWatchWidgets"',
      productName: '"LinkLoopWatchWidgets"',
      productReference: widgetProductUuid,
      productType: '"com.apple.product-type.app-extension"',
    };
    project.hash.project.objects["PBXNativeTarget"][`${widgetTargetUuid}_comment`] =
      "LinkLoopWatchWidgets";

    // Register widget target in the project's targets array
    const projectObj = project.getFirstProject().firstProject;
    if (projectObj.targets) {
      projectObj.targets.push({ value: widgetTargetUuid, comment: "LinkLoopWatchWidgets" });
    }

    // -- Widget PBXGroup + source files --
    const widgetGroup = project.addPbxGroup(
      [], "LinkLoopWatchWidgets", "LinkLoopWatchWidgets", '"<group>"'
    );
    project.addToPbxGroup(widgetGroup.uuid, mainGroupId);

    // Add widget swift files to widget target's Sources phase
    const widgetFileList = walkSync(widgetDest);
    for (const relFile of widgetFileList.filter(f => f.endsWith(".swift"))) {
      const absFile = `LinkLoopWatchWidgets/${relFile}`;
      const pbxFile = require("xcode/lib/pbxFile");
      const file = new pbxFile(absFile);
      if (!project.hasFile(file.path)) {
        file.fileRef = project.generateUuid();
        file.uuid = project.generateUuid();
        file.target = widgetTargetUuid;
        file.sourceTree = '"SOURCE_ROOT"';
        project.addToPbxFileReferenceSection(file);
        project.addToPbxBuildFileSection(file);
        const wSources = project.hash.project.objects["PBXSourcesBuildPhase"][widgetSourcesUuid];
        if (wSources && wSources.files) {
          wSources.files.push({ value: file.uuid, comment: `${path.basename(absFile)} in Sources` });
        }
        project.addToPbxGroup(file, widgetGroup.uuid);
      }
    }

    // Add widget xcassets if they exist
    const widgetAssets = path.join(widgetDest, "Assets.xcassets");
    if (fs.existsSync(widgetAssets)) {
      addResourceFileToTarget(
        project, "LinkLoopWatchWidgets/Assets.xcassets", widgetGroup.uuid, widgetTargetUuid
      );
    }

    // ════════════════════════════════════════════════════════════════════
    // EMBED: Add "Embed App Extensions" phase on WATCH target
    // This puts the .appex into Watch app's PlugIns/ (dstSubfolderSpec=13)
    // ════════════════════════════════════════════════════════════════════

    // Create a PBXBuildFile referencing the .appex product for embedding
    const embedBuildFileUuid = project.generateUuid();
    if (!project.hash.project.objects["PBXBuildFile"]) {
      project.hash.project.objects["PBXBuildFile"] = {};
    }
    project.hash.project.objects["PBXBuildFile"][embedBuildFileUuid] = {
      isa: "PBXBuildFile",
      fileRef: widgetProductUuid,
      settings: { ATTRIBUTES: ["RemoveHeadersOnCopy"] },
    };
    project.hash.project.objects["PBXBuildFile"][`${embedBuildFileUuid}_comment`] =
      "LinkLoopWatchWidgets.appex in Embed App Extensions";

    // Create the PBXCopyFilesBuildPhase
    const embedPhaseUuid = project.generateUuid();
    if (!project.hash.project.objects["PBXCopyFilesBuildPhase"]) {
      project.hash.project.objects["PBXCopyFilesBuildPhase"] = {};
    }
    project.hash.project.objects["PBXCopyFilesBuildPhase"][embedPhaseUuid] = {
      isa: "PBXCopyFilesBuildPhase",
      buildActionMask: 2147483647,
      dstPath: '""',
      dstSubfolderSpec: 13, // 13 = PlugIns folder
      files: [
        {
          value: embedBuildFileUuid,
          comment: "LinkLoopWatchWidgets.appex in Embed App Extensions",
        },
      ],
      name: '"Embed App Extensions"',
      runOnlyForDeploymentPostprocessing: 0,
    };
    project.hash.project.objects["PBXCopyFilesBuildPhase"][`${embedPhaseUuid}_comment`] =
      "Embed App Extensions";

    // Add embed phase to watch target's buildPhases
    const watchTargetObj = project.pbxNativeTargetSection()[watchTarget.uuid];
    if (watchTargetObj && watchTargetObj.buildPhases) {
      watchTargetObj.buildPhases.push({
        value: embedPhaseUuid,
        comment: "Embed App Extensions",
      });
    }

    // ════════════════════════════════════════════════════════════════════
    // DEPENDENCY: Watch target depends on Widget target
    // ════════════════════════════════════════════════════════════════════
    const proxyUuid = project.generateUuid();
    const depUuid = project.generateUuid();

    project.hash.project.objects["PBXContainerItemProxy"][proxyUuid] = {
      isa: "PBXContainerItemProxy",
      containerPortal: project.getFirstProject().uuid,
      proxyType: 1,
      remoteGlobalIDString: widgetTargetUuid,
      remoteInfo: '"LinkLoopWatchWidgets"',
    };
    project.hash.project.objects["PBXContainerItemProxy"][`${proxyUuid}_comment`] =
      "PBXContainerItemProxy";

    project.hash.project.objects["PBXTargetDependency"][depUuid] = {
      isa: "PBXTargetDependency",
      target: widgetTargetUuid,
      targetProxy: proxyUuid,
    };
    project.hash.project.objects["PBXTargetDependency"][`${depUuid}_comment`] =
      "PBXTargetDependency";

    if (watchTargetObj && watchTargetObj.dependencies) {
      watchTargetObj.dependencies.push({
        value: depUuid,
        comment: "PBXTargetDependency",
      });
    }

    // ── Add WatchSessionManager to iPhone target ──
    const mainTargetUuid = project.getFirstTarget().uuid;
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

    addSourceFileToTarget(
      project,
      `${appName}/WatchSessionManager.swift`,
      mainAppGroupKey,
      mainTargetUuid
    );

    return config;
  });

  // Step 4: Patch AppDelegate.swift with Watch integration
  config = withDangerousMod(config, [
    "ios",
    (config) => {
      const iosDir = config.modRequest.platformProjectRoot;
      const appName = config.modRequest.projectName;
      const appDelegatePath = path.join(iosDir, appName, "AppDelegate.swift");

      if (!fs.existsSync(appDelegatePath)) return config;

      let content = fs.readFileSync(appDelegatePath, "utf8");
      if (content.includes("WatchSessionManager")) return config;

      // Add imports
      if (!content.includes("import BackgroundTasks")) {
        content = content.replace(
          /(import React\b)/,
          "$1\nimport BackgroundTasks\nimport UserNotifications"
        );
      }

      // Add Watch activation + BGTask registration before the return in didFinishLaunching
      const returnLine = "return super.application(application, didFinishLaunchingWithOptions: launchOptions)";
      if (content.includes(returnLine)) {
        content = content.replace(
          returnLine,
          `// ── Watch Integration (injected by withWatchApp plugin) ──
    DispatchQueue.main.async {
      WatchSessionManager.shared.activate()
    }
    BGTaskScheduler.shared.register(
      forTaskWithIdentifier: "com.vibecmd.linkloop.glucoseRefresh",
      using: nil
    ) { task in
      self.handleBackgroundGlucoseRefresh(task: task as! BGAppRefreshTask)
    }

    ${returnLine}`
        );
      }

      // Add Watch lifecycle methods before ReactNativeDelegate class
      const watchMethods = `
  // MARK: - Watch Integration (injected by withWatchApp plugin)

  public override func applicationDidBecomeActive(_ application: UIApplication) {
    super.applicationDidBecomeActive(application)
    WatchSessionManager.shared.pushContextToWatch()
    WatchSessionManager.shared.startGlucosePushTimer()
  }

  public override func applicationWillResignActive(_ application: UIApplication) {
    super.applicationWillResignActive(application)
    WatchSessionManager.shared.pushGlucoseToWatch()
    WatchSessionManager.shared.stopGlucosePushTimer()
  }

  public override func applicationDidEnterBackground(_ application: UIApplication) {
    super.applicationDidEnterBackground(application)
    let request = BGAppRefreshTaskRequest(identifier: "com.vibecmd.linkloop.glucoseRefresh")
    request.earliestBeginDate = Date(timeIntervalSinceNow: 60)
    try? BGTaskScheduler.shared.submit(request)
  }

  private func handleBackgroundGlucoseRefresh(task: BGAppRefreshTask) {
    let request = BGAppRefreshTaskRequest(identifier: "com.vibecmd.linkloop.glucoseRefresh")
    request.earliestBeginDate = Date(timeIntervalSinceNow: 60)
    try? BGTaskScheduler.shared.submit(request)
    task.expirationHandler = { task.setTaskCompleted(success: false) }
    WatchSessionManager.shared.pushGlucoseToWatch { task.setTaskCompleted(success: true) }
  }
`;

      if (content.includes("class ReactNativeDelegate")) {
        content = content.replace(
          /}\s*\n\s*class ReactNativeDelegate/,
          `${watchMethods}}\n\nclass ReactNativeDelegate`
        );
      }

      fs.writeFileSync(appDelegatePath, content);
      return config;
    },
  ]);

  return config;
};

module.exports = withWatchApp;
