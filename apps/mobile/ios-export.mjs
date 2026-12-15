import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
process.chdir(fileURLToPath(new URL(".", import.meta.url)));
const out = path.resolve("../../dist-mobile");
const stage = fs.mkdtempSync(
  path.join(process.env.TEMP || process.env.TMPDIR || "/tmp", "suoha-ios-"),
);
const target = path.join(stage, "SUOHA-iOS");
fs.mkdirSync(out, { recursive: true });
fs.cpSync("ios/App", target, {
  recursive: true,
  filter: (p) =>
    !["xcuserdata", "DerivedData", "build"].includes(path.basename(p)),
});
const manifest = path.join(target, "CapApp-SPM/Package.swift");
let swift = fs.readFileSync(manifest, "utf8");
for (const name of ["preferences", "push-notifications"]) {
  const plugin = "node_modules/@capacitor/" + name;
  const to = path.join(target, "Plugins", name);
  fs.mkdirSync(to, { recursive: true });
  for (const file of ["Package.swift", "LICENSE", "ios"])
    fs.cpSync(path.join(plugin, file), path.join(to, file), {
      recursive: true,
      dereference: true,
    });
  swift = swift
    .split("\n")
    .map((line) =>
      line.includes("/@capacitor/" + name + '"')
        ? line.replace(/path: "[^"]+"/, 'path: "../Plugins/' + name + '"')
        : line,
    )
    .join("\n");
}
if (swift.includes("node_modules")) throw Error("Unexpected dependency path");
fs.writeFileSync(manifest, swift);
fs.writeFileSync(
  path.join(target, "打开说明.txt"),
  "用 Mac 上的 Xcode 打开 App.xcodeproj，等待 Swift 包解析完成。选择 App 靶标，为 com.supmacro.suoha 设置可用的开发团队和签名。选择目标设备并运行，或选择 Product → Archive 导出。应用启动后填写可信的 HTTPS 服务地址。此包不包含签名或推送凭据。",
);
execFileSync("tar", [
  "-a",
  "-cf",
  path.join(out, "SUOHA-2.0.0-iOS-Xcode.zip"),
  "-C",
  stage,
  "SUOHA-iOS",
]);
