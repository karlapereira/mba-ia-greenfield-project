/** The multipart upload does not exist: never created, aborted or completed. */
export class StorageUploadNotFoundError extends Error {
  constructor(options?: ErrorOptions) {
    super('Multipart upload not found', options);
    this.name = StorageUploadNotFoundError.name;
  }
}

/** Storage refused the part list; the multipart upload stays open. */
export class StoragePartsRejectedError extends Error {
  constructor(reason: string, options?: ErrorOptions) {
    super(`Storage rejected the uploaded parts: ${reason}`, options);
    this.name = StoragePartsRejectedError.name;
  }
}
