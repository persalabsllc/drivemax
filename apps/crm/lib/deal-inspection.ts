import type { DealFile } from "./sales-work";
const encoder = new TextEncoder();
const crcTable = Array.from({ length: 256 }, (_, i) => {
  let c = i;
  for (let bit = 0; bit < 8; bit++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  return c >>> 0;
});
function crc32(data: Uint8Array) {
  let c = 0xffffffff;
  for (const byte of data) c = (c >>> 8) ^ crcTable[(c ^ byte) & 255];
  return (c ^ 0xffffffff) >>> 0;
}
// ZIP STORE preserves the original bytes, including existing signature data.
export function originalArchive(
  entries: { name: string; bytes: Uint8Array<ArrayBuffer> }[],
) {
  const files: BlobPart[] = [],
    directory: BlobPart[] = [];
  let offset = 0,
    directorySize = 0;
  for (const e of entries) {
    const name = encoder.encode(e.name),
      length = e.bytes.length,
      crc = crc32(e.bytes);
    const local = new ArrayBuffer(30),
      l = new DataView(local);
    l.setUint32(0, 0x04034b50, true);
    l.setUint16(4, 20, true);
    l.setUint16(6, 0x800, true);
    l.setUint32(14, crc, true);
    l.setUint32(18, length, true);
    l.setUint32(22, length, true);
    l.setUint16(26, name.length, true);
    const central = new ArrayBuffer(46),
      d = new DataView(central);
    d.setUint32(0, 0x02014b50, true);
    d.setUint16(4, 20, true);
    d.setUint16(6, 20, true);
    d.setUint16(8, 0x800, true);
    d.setUint32(16, crc, true);
    d.setUint32(20, length, true);
    d.setUint32(24, length, true);
    d.setUint16(28, name.length, true);
    d.setUint32(42, offset, true);
    files.push(local, name, e.bytes);
    directory.push(central, name);
    offset += 30 + name.length + length;
    directorySize += 46 + name.length;
  }
  const end = new ArrayBuffer(22),
    d = new DataView(end);
  d.setUint32(0, 0x06054b50, true);
  d.setUint16(8, entries.length, true);
  d.setUint16(10, entries.length, true);
  d.setUint32(12, directorySize, true);
  d.setUint32(16, offset, true);
  return new Blob([...files, ...directory, end], { type: "application/zip" });
}
export async function inspectionDownload(
  opportunity: string,
  allFiles: DealFile[],
) {
  const files = allFiles
    .filter((f) => f.opportunity_id === opportunity)
    .sort(
      (a, b) =>
        a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id),
    );
  if (!files.length) throw Error("This deal has no archived originals.");
  if (files.reduce((sum, f) => sum + f.size, 0) > 200 * 1024 * 1024)
    throw Error(
      "These originals exceed the 200 MB browser export limit. Download them individually from the Vault.",
    );
  const entries: { name: string; bytes: Uint8Array<ArrayBuffer> }[] = [];
  const manifest = [];
  for (const f of files) {
    const response = await fetch("/api/deal-files/" + f.id, {
      cache: "no-store",
    });
    if (!response.ok)
      throw Error(
        "An original could not be read. No partial inspection bundle was created.",
      );
    const bytes = new Uint8Array(await response.arrayBuffer());
    const digest = Array.from(
      new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
      (b) => b.toString(16).padStart(2, "0"),
    ).join("");
    if (f.sha256 && f.sha256.toLowerCase() !== digest)
      throw Error(
        "An original does not match its archived fingerprint. Contact the owner.",
      );
    const name =
      "originals/" + f.id + "-" + f.name.replace(/[^\p{L}\p{N}. _-]/gu, "_");
    entries.push({ name, bytes });
    manifest.push({
      id: f.id,
      filename: name,
      type: f.kind,
      documentDate: f.document_date,
      archivedAt: f.created_at,
      retainUntil: f.retain_until,
      sha256: digest,
    });
  }
  entries.push({
    name: "manifest.json",
    bytes: encoder.encode(
      JSON.stringify(
        { opportunity, exportedAt: new Date().toISOString(), files: manifest },
        null,
        2,
      ),
    ),
  });
  const url = URL.createObjectURL(originalArchive(entries)),
    anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "Drive-Max-Deal-" + opportunity.slice(0, 8) + ".zip";
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
