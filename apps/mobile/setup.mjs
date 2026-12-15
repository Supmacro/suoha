import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const cli = require.resolve("@capacitor/cli/bin/capacitor");
for (const platform of ["ios", "android"]) {
  execFileSync(
    process.execPath,
    [cli, fs.existsSync(platform) ? "sync" : "add", platform],
    { stdio: "inherit" },
  );
}
const f = "ios/App/App/AppDelegate.swift";
let src = fs.readFileSync(f, "utf8");
if (!src.includes("capacitorDidRegisterForRemoteNotifications")) {
  src =
    src.slice(0, src.lastIndexOf("}")) +
    `
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        NotificationCenter.default.post(name: .capacitorDidRegisterForRemoteNotifications, object: deviceToken)
    }
    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NotificationCenter.default.post(name: .capacitorDidFailToRegisterForRemoteNotifications, object: error)
    }
}
`;
  fs.writeFileSync(f, src);
}

const gradle = "android/app/build.gradle";
fs.writeFileSync(
  gradle,
  fs
    .readFileSync(gradle, "utf8")
    .replace(/versionCode \d+/, "versionCode 20000")
    .replace(/versionName "[^"]+"/, 'versionName "2.0.0"'),
);
const manifest = "android/app/src/main/AndroidManifest.xml";
const srcXml = fs.readFileSync(manifest, "utf8");
if (!srcXml.includes("android:networkSecurityConfig"))
  fs.writeFileSync(
    manifest,
    srcXml.replace(
      "<application",
      '<application android:networkSecurityConfig="@xml/network_security_config"',
    ),
  );
fs.writeFileSync(
  "android/app/src/main/res/xml/network_security_config.xml",
  '<network-security-config><base-config cleartextTrafficPermitted="false"/><domain-config cleartextTrafficPermitted="true"><domain includeSubdomains="false">127.0.0.1</domain></domain-config></network-security-config>',
);

const project = "ios/App/App.xcodeproj/project.pbxproj";
fs.writeFileSync(
  project,
  fs
    .readFileSync(project, "utf8")
    .replaceAll(
      /CURRENT_PROJECT_VERSION = [^;]+;/g,
      "CURRENT_PROJECT_VERSION = 20000;",
    )
    .replaceAll(/MARKETING_VERSION = [^;]+;/g, "MARKETING_VERSION = 2.0.0;"),
);
