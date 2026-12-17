function encodeSubject(subject: string): string {
  if (/^[\x20-\x7E]*$/.test(subject)) return subject;
  return `=?UTF-8?B?${Buffer.from(subject, "utf8").toString("base64")}?=`;
}

/** Build a multipart MIME message with a PDF attachment for Gmail users.messages.send. */
export function buildGmailRawMessage(opts: {
  from: string;
  to: string[];
  subject: string;
  textBody: string;
  filename: string;
  pdfBytes: Uint8Array;
}): string {
  const boundary = `pkl_boundary_${Date.now().toString(36)}`;
  const toHeader = opts.to.join(", ");
  const safeName = opts.filename.replace(/[\r\n"]/g, "_").slice(0, 180) || "report.pdf";
  const text = opts.textBody.replace(/\r?\n/g, "\r\n");
  const pdfB64 = Buffer.from(opts.pdfBytes).toString("base64");

  const mime = [
    `From: ${opts.from}`,
    `To: ${toHeader}`,
    `Subject: ${encodeSubject(opts.subject)}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: 7bit",
    "",
    text,
    "",
    `--${boundary}`,
    "Content-Type: application/pdf",
    "Content-Transfer-Encoding: base64",
    `Content-Disposition: attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(safeName)}`,
    "",
    pdfB64.replace(/(.{76})/g, "$1\r\n"),
    "",
    `--${boundary}--`,
    "",
  ].join("\r\n");

  return Buffer.from(mime, "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}
