// Generates a self-signed signing certificate (PKCS#12) for development.
// Output: .certs/dev-signing.p12 and prints the base64 for SIGNING_P12_BASE64.
// In production, replace with a certificate issued by a CA (see README "Signing certificate").
import forge from "node-forge";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";

const out = process.argv[2] ?? ".certs/dev-signing.p12";
const passphrase = process.env.SIGNING_P12_PASSPHRASE ?? "xeal-dev";
if (existsSync(out) && !process.argv.includes("--force")) {
  console.log(`${out} exists (use --force to regenerate)`);
  process.exit(0);
}
const keys = forge.pki.rsa.generateKeyPair(2048);
const cert = forge.pki.createCertificate();
cert.publicKey = keys.publicKey;
cert.serialNumber = "01" + forge.util.bytesToHex(forge.random.getBytesSync(8));
cert.validity.notBefore = new Date();
cert.validity.notAfter = new Date(Date.now() + 1000 * 60 * 60 * 24 * 365 * 3);
const attrs = [
  { name: "commonName", value: "Xeal Development Seal" },
  { name: "organizationName", value: "Xeal (development)" },
  { name: "countryName", value: "US" },
];
cert.setSubject(attrs);
cert.setIssuer(attrs);
cert.setExtensions([
  { name: "basicConstraints", cA: false },
  { name: "keyUsage", digitalSignature: true, nonRepudiation: true },
  { name: "extKeyUsage", emailProtection: true },
  { name: "subjectKeyIdentifier" },
]);
cert.sign(keys.privateKey, forge.md.sha256.create());
const p12 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], passphrase, {
  algorithm: "3des",
  friendlyName: "xeal-seal",
});
const der = Buffer.from(forge.asn1.toDer(p12).getBytes(), "binary");
mkdirSync(out.split("/").slice(0, -1).join("/") || ".", { recursive: true });
writeFileSync(out, der);
console.log(`wrote ${out} (passphrase: ${passphrase})`);
if (process.argv.includes("--print-base64")) console.log(der.toString("base64"));
