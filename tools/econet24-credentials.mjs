import fs from "node:fs/promises";

async function readSecretFile(file) {
  if (!file) return null;
  try {
    return (await fs.readFile(file, "utf8")).trim();
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

export async function loadEconetCredentials() {
  const username = process.env.ECONET24_USERNAME
    || await readSecretFile(process.env.ECONET24_USERNAME_FILE || "/run/secrets/econet24_username");
  const password = process.env.ECONET24_PASSWORD
    || await readSecretFile(process.env.ECONET24_PASSWORD_FILE || "/run/secrets/econet24_password");
  if (!username || !password) return null;
  return { username, password };
}
