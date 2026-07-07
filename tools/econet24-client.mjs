import { connectEconetBrowser } from "./econet24-browser.mjs";
import { loadEconetCredentials } from "./econet24-credentials.mjs";
import { createEconetHttpClient } from "./econet24-http.mjs";

let sharedHttpClient = null;

export async function connectEconet(config) {
  const credentials = await loadEconetCredentials();
  if (credentials) {
    if (!sharedHttpClient) sharedHttpClient = createEconetHttpClient({ ...config, ...credentials });
    return sharedHttpClient;
  }
  if (process.env.ECONET24_REQUIRE_CREDENTIALS === "true") {
    throw new Error("ecoNET24 credentials are required but were not configured");
  }
  return connectEconetBrowser(config);
}
