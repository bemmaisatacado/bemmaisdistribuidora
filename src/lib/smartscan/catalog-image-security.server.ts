import { createHmac, timingSafeEqual, createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { isIP } from "node:net";
import { z } from "zod";
import { catalogPhotoBytesValid, MAX_CATALOG_PHOTO_BYTES } from "./catalog-photo.ts";
import { imageCandidate } from "./catalog-capture.ts";
export function publicImageAddress(address: string) {
  if (isIP(address) !== 4) return false;
  const [a, b, c] = address.split(".").map(Number);
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || b === 0 || (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113)
  );
}
export function publicImageUrl(raw: string) {
  const url = new URL(raw);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    (url.port && url.port !== "443") ||
    isIP(url.hostname) ||
    !url.hostname.includes(".") ||
    /\.(local|internal|localhost)\.?$/i.test(url.hostname) ||
    url.hostname.endsWith(".")
  )
    throw Error("IMAGE_SOURCE_INVALID");
  return url;
}
const signedImage = imageCandidate
  .extend({
    userId: z.string().uuid(),
    identity: z.string().max(15000),
    expires: z.number(),
    sha256: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
  })
  .strict();
export type SignedImage = z.infer<typeof signedImage>;
function secret() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw Error("IMAGE_SIGNING_UNAVAILABLE");
  return createHmac("sha256", key).update("bemmais/catalog-image/v1").digest();
}
export function signCatalogImage(value: SignedImage) {
  const payload = Buffer.from(JSON.stringify(signedImage.parse(value))).toString("base64url");
  return payload + "." + createHmac("sha256", secret()).update(payload).digest("base64url");
}
export function verifyCatalogImage(token: string, userId: string, identity: string) {
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra) throw Error("IMAGE_TOKEN_INVALID");
  const expected = createHmac("sha256", secret()).update(payload).digest();
  const actual = Buffer.from(signature, "base64url");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
    throw Error("IMAGE_TOKEN_INVALID");
  const value = signedImage.parse(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")));
  if (value.userId !== userId || value.identity !== identity || value.expires < Date.now())
    throw Error("IMAGE_TOKEN_INVALID");
  publicImageUrl(value.imageUrl);
  publicImageUrl(value.sourceUrl);
  return value;
}
export async function downloadCatalogImage(
  raw: string,
  redirects = 0,
): Promise<{ bytes: Buffer; mime: string; hash: string }> {
  if (redirects > 3) throw Error("IMAGE_REDIRECT_LIMIT");
  const url = publicImageUrl(raw);
  const addresses = await lookup(url.hostname, { all: true, verbatim: true });
  if (addresses.some((a) => a.family === 4 && !publicImageAddress(a.address)))
    throw Error("IMAGE_SOURCE_INVALID");
  const address = addresses.find((a) => a.family === 4 && publicImageAddress(a.address));
  if (!address) throw Error("IMAGE_SOURCE_INVALID");
  const result = await new Promise<{ redirect: string } | { bytes: Buffer; mime: string }>(
    (resolve, reject) => {
      const req = request(
        url,
        {
          method: "GET",
          agent: false,
          family: 4,
          lookup: (_hostname, _options, done) => done(null, address.address, 4),
          headers: {
            Accept: "image/jpeg,image/png,image/webp",
            "User-Agent": "BemMais-Catalog/1.0",
          },
        },
        (res) => {
          if (
            res.statusCode &&
            [301, 302, 303, 307, 308].includes(res.statusCode) &&
            res.headers.location
          ) {
            res.resume();
            resolve({ redirect: new URL(res.headers.location, url).href });
            return;
          }
          const mime = String(res.headers["content-type"] ?? "")
            .split(";")[0]
            .trim()
            .toLowerCase();
          if (
            res.statusCode !== 200 ||
            !["image/jpeg", "image/png", "image/webp"].includes(mime) ||
            Number(res.headers["content-length"] ?? 0) > MAX_CATALOG_PHOTO_BYTES
          ) {
            res.destroy();
            reject(Error("IMAGE_UNAVAILABLE"));
            return;
          }
          const chunks: Buffer[] = [];
          let size = 0;
          res.on("data", (chunk: Buffer) => {
            size += chunk.length;
            if (size > MAX_CATALOG_PHOTO_BYTES) {
              res.destroy();
              reject(Error("IMAGE_TOO_LARGE"));
            } else chunks.push(chunk);
          });
          res.on("end", () => resolve({ bytes: Buffer.concat(chunks), mime }));
          res.on("error", reject);
        },
      );
      req.setTimeout(8000, () => req.destroy(Error("IMAGE_TIMEOUT")));
      req.on("error", reject);
      req.end();
    },
  );
  if ("redirect" in result) return downloadCatalogImage(result.redirect, redirects + 1);
  if (!catalogPhotoBytesValid(result.mime, result.bytes)) throw Error("IMAGE_INVALID");
  return { ...result, hash: createHash("sha256").update(result.bytes).digest("hex") };
}
