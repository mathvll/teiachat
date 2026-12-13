// Every web-client file is imported here so `bun build --compile` embeds it in the binary.
// Adding a file to public/? Add one line below.
import indexHtml from "../public/index.html" with { type: "file" };

import tokensCss from "../public/css/tokens.css" with { type: "file" };
import baseCss from "../public/css/base.css" with { type: "file" };
import compactCss from "../public/css/compact.css" with { type: "file" };
import mobileCss from "../public/css/mobile.css" with { type: "file" };
import tabletCss from "../public/css/tablet.css" with { type: "file" };
import desktopCss from "../public/css/desktop.css" with { type: "file" };

// @ts-ignore -- embedded as a file, not type-checked
import mainJs from "../public/js/main.js" with { type: "file" };
// @ts-ignore -- embedded as a file, not type-checked
import stateJs from "../public/js/state.js" with { type: "file" };
// @ts-ignore -- embedded as a file, not type-checked
import themeJs from "../public/js/theme.js" with { type: "file" };
// @ts-ignore -- embedded as a file, not type-checked
import socketJs from "../public/js/socket.js" with { type: "file" };
// @ts-ignore -- embedded as a file, not type-checked
import renderJs from "../public/js/render.js" with { type: "file" };
// @ts-ignore -- embedded as a file, not type-checked
import composerJs from "../public/js/composer.js" with { type: "file" };
// @ts-ignore -- embedded as a file, not type-checked
import draftsJs from "../public/js/drafts.js" with { type: "file" };
// @ts-ignore -- embedded as a file, not type-checked
import profileJs from "../public/js/profile.js" with { type: "file" };
// @ts-ignore -- embedded as a file, not type-checked
import actionsJs from "../public/js/actions.js" with { type: "file" };
// @ts-ignore -- embedded as a file, not type-checked
import uiJs from "../public/js/ui.js" with { type: "file" };
// @ts-ignore -- embedded as a file, not type-checked
import peopleJs from "../public/js/people.js" with { type: "file" };
// @ts-ignore -- embedded as a file, not type-checked
import activityJs from "../public/js/activity.js" with { type: "file" };
// @ts-ignore -- embedded as a file, not type-checked
import channelsJs from "../public/js/channels.js" with { type: "file" };
// @ts-ignore -- embedded as a file, not type-checked
import notifyJs from "../public/js/notify.js" with { type: "file" };
// @ts-ignore -- embedded as a file, not type-checked
import swJs from "../public/sw.js" with { type: "file" };
// @ts-ignore -- embedded as a file
import manifest from "../public/manifest.webmanifest" with { type: "file" };
// @ts-ignore -- embedded as a file
import icon192 from "../public/icon-192.png" with { type: "file" };
// @ts-ignore -- embedded as a file
import icon512 from "../public/icon-512.png" with { type: "file" };
// @ts-ignore -- embedded as a file
import appleIcon from "../public/apple-touch-icon.png" with { type: "file" };

const s = (p: unknown) => p as string;

export const ASSETS: Record<string, string> = {
  "/": s(indexHtml),
  "/css/tokens.css": s(tokensCss),
  "/css/base.css": s(baseCss),
  "/css/compact.css": s(compactCss),
  "/css/mobile.css": s(mobileCss),
  "/css/tablet.css": s(tabletCss),
  "/css/desktop.css": s(desktopCss),
  "/js/main.js": s(mainJs),
  "/js/state.js": s(stateJs),
  "/js/theme.js": s(themeJs),
  "/js/socket.js": s(socketJs),
  "/js/render.js": s(renderJs),
  "/js/composer.js": s(composerJs),
  "/js/drafts.js": s(draftsJs),
  "/js/actions.js": s(actionsJs),
  "/js/profile.js": s(profileJs),
  "/js/ui.js": s(uiJs),
  "/js/people.js": s(peopleJs),
  "/js/activity.js": s(activityJs),
  "/js/channels.js": s(channelsJs),
  "/js/notify.js": s(notifyJs),
  "/sw.js": s(swJs),
  "/manifest.webmanifest": s(manifest),
  "/icon-192.png": s(icon192),
  "/icon-512.png": s(icon512),
  "/apple-touch-icon.png": s(appleIcon),
};

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  webmanifest: "application/manifest+json",
  png: "image/png",
};

export const contentType = (path: string) => TYPES[path === "/" ? "html" : path.split(".").pop()!] ?? "application/octet-stream";
