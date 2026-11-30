const { withAppBuildGradle, withMainApplication, withDangerousMod } = require("@expo/config-plugins");
const fs = require("fs");
const path = require("path");

module.exports = function withShellMateSsh(config) {
  config = withAppBuildGradle(config, (cfg) => {
    let c = cfg.modResults.contents;
    if (!c.includes("com.github.mwiede:jsch")) {
      c = c.replace(
        /dependencies\s*\{/,
        `dependencies {\n    implementation("com.github.mwiede:jsch:0.2.21")\n    implementation("org.bouncycastle:bcprov-jdk18on:1.78.1")`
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
      const destDir = path.join(
        cfg.modRequest.platformProjectRoot,
        "app/src/main/java/com/ayushpandey/shellmate/ssh"
      );
      fs.mkdirSync(destDir, { recursive: true });
      for (const file of ["ShellMateSshModule.kt", "ShellMateSshPackage.kt"]) {
        fs.copyFileSync(path.join(cfg.modRequest.projectRoot, "native/android", file), path.join(destDir, file));
      }
      return cfg;
    },
  ]);

  return config;
};
