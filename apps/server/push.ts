import { connect } from "node:http2";
import { sign, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
const env = process.env;
const encode = (x) => Buffer.from(JSON.stringify(x)).toString("base64url");
function jwt(header, body, key) {
  const input = encode(header) + "." + encode(body);
  return (
    input +
    "." +
    sign("sha256", Buffer.from(input), {
      key,
      dsaEncoding: "ieee-p1363",
    }).toString("base64url")
  );
}
let token = "",
  expires = 0;
async function android(device, title, body) {
  const account = JSON.parse(readFileSync(env.FCM_ACCOUNT, "utf8"));
  const iat = Math.floor(Date.now() / 1000);
  if (expires < iat) {
    const aud = "https://oauth2.googleapis.com/token";
    const assertion = jwt(
      { alg: "RS256", typ: "JWT" },
      {
        iss: account.client_email,
        scope: "https://www.googleapis.com/auth/firebase.messaging",
        aud,
        iat,
        exp: iat + 3600,
      },
      account.private_key,
    );
    const auth = await fetch(aud, {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!auth.ok) throw Error("FCM 授权失败");
    token = (await auth.json()).access_token;
    expires = iat + 3300;
  }
  const r = await fetch(
    "https://fcm.googleapis.com/v1/projects/" +
      encodeURIComponent(account.project_id) +
      "/messages:send",
    {
      method: "POST",
      headers: {
        authorization: "Bearer " + token,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        message: { token: device.token, notification: { title, body } },
      }),
      signal: AbortSignal.timeout(10000),
    },
  );
  if (!r.ok) throw Error("FCM " + r.status);
}
async function ios(device, title, body) {
  const bearer = jwt(
    { alg: "ES256", kid: env.APNS_KEY_ID },
    { iss: env.APNS_TEAM_ID, iat: Math.floor(Date.now() / 1000) },
    readFileSync(env.APNS_KEY),
  );
  return new Promise<void>((resolve, reject) => {
    const client = connect(
      env.APNS_SANDBOX === "1"
        ? "https://api.sandbox.push.apple.com"
        : "https://api.push.apple.com",
    );
    client.setTimeout(10000, () => client.destroy(Error("APNs timeout")));
    client.on("error", reject);
    const req = client.request({
      ":method": "POST",
      ":path": "/3/device/" + device.token,
      authorization: "bearer " + bearer,
      "apns-topic": "com.supmacro.suoha",
      "apns-push-type": "alert",
    });
    req.on("error", reject);
    req.on("close", () => client.close());
    req.on("response", (h) =>
      h[":status"] === 200 ? resolve() : reject(Error("APNs " + h[":status"])),
    );
    req.resume();
    req.end(
      JSON.stringify({ aps: { alert: { title, body }, sound: "default" } }),
    );
  });
}
export function pushRoutes(route, store) {
  const list = () => store.list("device");
  const clean = ({ token, ...rest }) => rest;
  const ready = (p) =>
    p === "android"
      ? !!env.FCM_ACCOUNT
      : !!(env.APNS_KEY && env.APNS_TEAM_ID && env.APNS_KEY_ID);
  route("GET", "devices", () => list().map(clean));
  route("POST", "devices/register", (_, b) => {
    if (
      !["ios", "android"].includes(b.platform) ||
      typeof b.token !== "string" ||
      !/^[A-Za-z0-9_:.-]{20,4096}$/.test(b.token)
    )
      throw Object.assign(Error("无效设备"), { statusCode: 400 });
    if (!ready(b.platform))
      throw Object.assign(Error("服务端未配置推送凭据"), { statusCode: 503 });
    const id = createHash("sha256").update(b.token).digest("hex");
    const device = { id, platform: b.platform, token: b.token, enabled: true };
    store.put("device", id, device);
    return clean(device);
  });
  route("DELETE", "devices/:id", (p) => ({
    removed: store.db
      .prepare("DELETE FROM records WHERE kind='device' AND id=?")
      .run(p.id).changes,
  }));
  route("POST", "devices/push-settings", (_, b) => {
    const d = store.get("device", b.id);
    if (!d || typeof b.enabled !== "boolean")
      throw Object.assign(Error("设备或参数错误"), { statusCode: 400 });
    d.enabled = b.enabled;
    store.put("device", d.id, d);
    return clean(d);
  });
  return async (event) => {
    if (event.type !== "strategy.signal" && event.type !== "radar.alert")
      return;
    const focus =
      event.type === "radar.alert"
        ? event.data.filter((x) => x.level !== "A")
        : null;
    if (focus && !focus.length) return;
    const title = focus
      ? "SUOHA · 主线雷达"
      : "SUOHA · " + event.data.count + " 条新研究信号";
    const body = focus
      ? focus
          .slice(0, 3)
          .map((x) => x.name + " " + x.type + " · " + x.stock)
          .join("、")
      : event.data.signals
          .slice(0, 3)
          .map((s) => s.stock + " " + s.name)
          .join("、");
    for (const d of list().filter((x) => x.enabled && ready(x.platform))) {
      try {
        await (d.platform === "ios" ? ios : android)(d, title, body);
        d.error = null;
      } catch {
        d.error = "推送失败";
      }
      if (store.get("device", d.id))
        store.put("device", d.id, {
          ...store.get("device", d.id),
          error: d.error,
          lastAt: Date.now(),
        });
    }
  };
}
