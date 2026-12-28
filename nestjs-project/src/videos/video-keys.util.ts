/** Deterministic keys: repeating an operation overwrites the same object. */
export function originalKey(videoId: string): string {
  return `videos/${videoId}/original`;
}

export function thumbnailKey(videoId: string): string {
  return `videos/${videoId}/thumbnails/default.jpg`;
}
