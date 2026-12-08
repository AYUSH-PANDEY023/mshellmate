const { withAndroidManifest, withAppBuildGradle, withMainApplication, withDangerousMod } = require("@expo/config-plugins");
const fs = require("fs");
const path = require("path");

module.exports = function withShellMateSsh(config) {
  config = withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    const perms = manifest["uses-permission"] || [];
    if (!perms.some((p) => p.$?.["android:name"] === "android.permission.FOREGROUND_SERVICE_DATA_SYNC")) {
      perms.push({ $: { "android:name": "android.permission.FOREGROUND_SERVICE_DATA_SYNC" } });
    }
    manifest["uses-permission"] = perms;
    const app = manifest.application?.[0];
    if (app) {
      app.$ = app.$ || {};
      app.$["android:extractNativeLibs"] = "true";
      app.service = app.service || [];
      if (!app.service.some((s) => s.$?.["android:name"] === "com.ayushpandey.shellmate.ssh.SshKeepAliveService")) {
        app.service.push({
          $: {
            "android:name": "com.ayushpandey.shellmate.ssh.SshKeepAliveService",
            "android:foregroundServiceType": "dataSync",
            "android:exported": "false",
          },
        });
      }
    }
    return cfg;
  });

  config = withAppBuildGradle(config, (cfg) => {
    let c = cfg.modResults.contents;
    if (!c.includes("com.github.mwiede:jsch")) {
      c = c.replace(
        /dependencies\s*\{/,
        `dependencies {\n    implementation("com.github.mwiede:jsch:0.2.21")\n    implementation("org.bouncycastle:bcprov-jdk18on:1.78.1")
    implementation("org.apache.commons:commons-compress:1.26.2")`
      );
    }
    if (c.includes("useLegacyPackaging")) {
      c = c.replace(/useLegacyPackaging\s*=\s*[^\n]+/g, "useLegacyPackaging = true");
    } else {
      c = c.replace(
        /android\s*\{/,
        `android {\n    packagingOptions {\n        jniLibs {\n            useLegacyPackaging = true\n        }\n    }`
      );
    }
    if (!c.includes("META-INF/versions")) {
      c = c.replace(
        /android\s*\{/,
        `android {\n    packagingOptions {\n        resources {\n            excludes += ["META-INF/versions/**/OSGI-INF/MANIFEST.MF", "META-INF/DEPENDENCIES"]\n        }\n    }`
      );
    }
    cfg.modResults.contents = c;
    return cfg;
  });

  config = withMainApplication(config, (cfg) => {
    const c = cfg.modResults.contents;
    if (!c.includes("ShellMateSshPackage")) {
      cfg.modResults.contents = c
        .replace(
          "import com.facebook.react.ReactPackage",
          "import com.facebook.react.ReactPackage\nimport com.ayushpandey.shellmate.ssh.ShellMateSshPackage"
        )
        .replace(
          "PackageList(this).packages",
          "PackageList(this).packages.apply { add(ShellMateSshPackage()) }"
        );
    }
    return cfg;
  });

  config = withDangerousMod(config, [
    "android",
    async (cfg) => {
      const destDir = path.join(cfg.modRequest.platformProjectRoot, "app/src/main/java/com/ayushpandey/shellmate/ssh");
      fs.mkdirSync(destDir, { recursive: true });
      for (const file of ["ShellMateSshModule.kt", "ShellMateSshPackage.kt", "SshKeepAliveService.kt", "LocalhostModule.kt"]) {
        fs.copyFileSync(path.join(cfg.modRequest.projectRoot, "native/android", file), path.join(destDir, file));
      }
      return cfg;
    },
  ]);

  return config;
};
