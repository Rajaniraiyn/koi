// The windows tests open the apps in, by platform: a desktop window wide enough for the sidebar and a panel beside the
// session, a phone portrait. A test that needs another size says so where it opens (and why).
export const desktop = {
  macos: { platform: "macos", width: 1000, height: 700 },
  linux: { platform: "linux", width: 1000, height: 700 },
} as const;

export const phone = {
  ios: { platform: "ios", width: 390, height: 844 },
  android: { platform: "android", width: 390, height: 844 },
} as const;
