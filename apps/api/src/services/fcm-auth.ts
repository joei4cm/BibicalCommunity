import { importPKCS8, SignJWT } from "jose";

// Shared by the Worker and the non-delivering production permission check.
export async function requestGoogleBearer(account: string, key: string, signal?: AbortSignal) {
  const url = "https://oauth2.googleapis.com/token";
  const assertion = await new SignJWT({
    scope: "https://www.googleapis.com/auth/firebase.messaging",
  })
    .setProtectedHeader({ alg: "RS256" })
    .setIssuer(account)
    .setAudience(url)
    .setIssuedAt()
    .setExpirationTime("50m")
    .sign(await importPKCS8(key, "RS256"));
  const response = await fetch(url, {
    method: "POST",
    redirect: "error",
    signal,
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  const { access_token } = await response.json<{ access_token?: string }>();
  if (!response.ok || typeof access_token !== "string" || !access_token)
    throw new Error("FCM authorization failed");
  return access_token;
}
