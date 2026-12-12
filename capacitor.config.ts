import type { CapacitorConfig } from "@capacitor/cli";

const hostedApp = new URL(process.env["ERP_ANDROID_URL"]?.trim() || "https://erp.example.invalid");
if (hostedApp.protocol !== "https:" || hostedApp.username || hostedApp.password) {
  throw new Error("ERP_ANDROID_URL must be the HTTPS URL of the deployed ERP without credentials.");
}

const config: CapacitorConfig = {
  appId: "com.smartinventory.erp",
  appName: "Smart Inventory ERP",
  webDir: "android/web",
  server: {
    androidScheme: "https",
    url: hostedApp.href,
    errorPath: "index.html",
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 0,
    },
    BarcodeScanner: {
      preferBackgroundCamera: false,
      torchEnabled: false,
    },
  },
  android: {
    allowMixedContent: false,
    captureInput: true,
    backgroundColor: "#0f172a",
  },
};

export default config;
