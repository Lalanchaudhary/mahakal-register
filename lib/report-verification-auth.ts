import { createHash, timingSafeEqual } from "node:crypto";

export function validateVerifierToken(candidate: string | null) {
  const configuredToken = process.env.REPORT_VERIFIER_TOKEN;
  if (!configuredToken || configuredToken.length < 32 || configuredToken === process.env.APP_ACCESS_TOKEN) {
    return { authorized: false, configurationError: true };
  }
  if (!candidate) return { authorized: false, configurationError: false };

  const configuredDigest = createHash("sha256").update(configuredToken).digest();
  const candidateDigest = createHash("sha256").update(candidate).digest();
  return {
    authorized: timingSafeEqual(configuredDigest, candidateDigest),
    configurationError: false,
  };
}

export function getVerifierLabel() {
  const label = process.env.REPORT_VERIFIER_NAME?.trim().slice(0, 100);
  return label || "Authorized verifier";
}
