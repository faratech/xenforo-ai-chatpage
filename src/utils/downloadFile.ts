export const downloadFile = (
  artifact: { filename: string; blob: Blob },
  targetDocument: Document = document,
): void => {
  const objectUrl = URL.createObjectURL(artifact.blob);
  const link = targetDocument.createElement('a');
  link.href = objectUrl;
  link.download = artifact.filename;
  link.hidden = true;
  targetDocument.body.append(link);
  link.click();
  link.remove();
  // The URL used to be revoked synchronously after click(); engines that
  // start the save asynchronously (Safari defers until the user confirms)
  // could then resolve a dead URL and produce an empty download. A deferred
  // revoke leaves the blob alive long enough for the save to read it.
  targetDocument.defaultView?.setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
};
